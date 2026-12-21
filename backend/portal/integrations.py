"""Authenticated hospital-scoped ingress. Durable receipt precedes processing.

Email/SMS/voice/Telegram adapters accept the documented normalised envelope
from n8n or a provider gateway. WhatsApp accepts Meta's native webhook.
No arbitrary URL is fetched by this endpoint; media is stored for explicit
staff review until a gateway has uploaded it through the private upload API.
"""

import hashlib
import hmac
import json
import logging
import os
from uuid import UUID, uuid4
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field
from database.client import supabase
from portal.security import one
from portal.models import Upload

router = APIRouter(prefix="/api/v2/inbound", tags=["Hospital integrations"])
log = logging.getLogger("clinops.ingress")


class Envelope(BaseModel):
    source_id: str = Field(min_length=1, max_length=200)
    sender: str = Field(min_length=1, max_length=200)
    body: str = Field(default="", max_length=20000)
    media: list[dict] = Field(default_factory=list, max_length=5)


def configuration(integration_id):
    cfg = one("clinops_integrations", id=integration_id, enabled=True)
    if not cfg or not one("clinops_hospitals", id=cfg["hospital_id"], active=True):
        raise HTTPException(404, "Integration unavailable")
    secret = os.getenv(cfg["secret_env"])
    if not secret:
        raise HTTPException(503, "Integration is not configured")
    return cfg, secret


@router.get("/{integration_id}")
def verify(integration_id: UUID, request: Request):
    cfg, secret = configuration(integration_id)
    p = request.query_params
    if (
        cfg["provider"] == "whatsapp"
        and p.get("hub.mode") == "subscribe"
        and hmac.compare_digest(p.get("hub.verify_token", ""), secret)
    ):
        return Response(p.get("hub.challenge", ""), media_type="text/plain")
    raise HTTPException(403, "Verification failed")


def capture(cfg, envelope, code=None, urgent=False):
    from portal.channels import code_from_text, urgent_text

    try:
        return (
            supabase.rpc(
                "clinops_capture",
                {
                    "i": cfg["id"],
                    "source": envelope.source_id,
                    "sender_address": envelope.sender,
                    "text_body": envelope.body,
                    "media_items": envelope.media,
                    "code": code or code_from_text(envelope.body),
                    "is_urgent": urgent or urgent_text(envelope.body),
                },
            )
            .execute()
            .data
        )
    except Exception as exc:
        code = str(getattr(exc, "code", ""))
        log.warning(
            "Receipt persistence failed exception=%s code=%s",
            type(exc).__name__,
            code if code.isalnum() and len(code) <= 16 else "unavailable",
        )
        raise HTTPException(503, "Receipt could not be persisted. Retry this event.")


def gateway_auth(integration_id, authorization):
    cfg, secret = configuration(integration_id)
    if not hmac.compare_digest(authorization, "Bearer " + secret):
        raise HTTPException(403, "Invalid integration credentials")
    return cfg


@router.post("/{integration_id}/uploads")
def gateway_upload(integration_id: UUID, body: Upload, request: Request):
    cfg = gateway_auth(integration_id, request.headers.get("authorization", ""))
    from portal.api import BUCKET

    aid = str(uuid4())
    path = f"{cfg['hospital_id']}/integration/{cfg['id']}/{aid}"
    signed = supabase.storage.from_(BUCKET).create_signed_upload_url(path)
    supabase.table("clinops_attachments").insert(
        {
            "id": aid,
            "hospital_id": cfg["hospital_id"],
            "integration_id": cfg["id"],
            "uploaded_by": None,
            "storage_path": path,
            **body.model_dump(),
        }
    ).execute()
    return {
        "id": aid,
        "path": path,
        "token": signed["token"],
        "supabase_url": os.environ["SUPABASE_URL"],
    }


@router.post("/{integration_id}")
async def inbound(integration_id: UUID, request: Request):
    # The limit also protects oversized JSON before decoding.
    from starlette.concurrency import run_in_threadpool

    cfg, secret = await run_in_threadpool(configuration, integration_id)
    raw = b""
    async for chunk in request.stream():
        raw += chunk
        if len(raw) > 256 * 1024:
            raise HTTPException(413, "Event is too large")
    if cfg["provider"] == "whatsapp":
        signature = request.headers.get("x-hub-signature-256", "")
        app_secret = os.getenv(cfg["secret_env"] + "_APP_SECRET")
        if not app_secret:
            raise HTTPException(503, "WhatsApp app secret is not configured")
        expected = (
            "sha256=" + hmac.new(app_secret.encode(), raw, hashlib.sha256).hexdigest()
        )
        if not hmac.compare_digest(signature, expected):
            raise HTTPException(403, "Invalid signature")
    elif not hmac.compare_digest(
        request.headers.get("authorization", ""), "Bearer " + secret
    ):
        raise HTTPException(403, "Invalid integration credentials")
    # All sync DB calls run outside the event loop.
    from starlette.concurrency import run_in_threadpool

    try:
        payload = json.loads(raw)
    except ValueError:
        raise HTTPException(422, "Invalid JSON")
    if not isinstance(payload, dict):
        raise HTTPException(422, "Expected an event object")
    envelopes = []
    if cfg["provider"] == "whatsapp":
        for entry in payload.get("entry", []):
            for change in entry.get("changes", []):
                value = change.get("value", {})
                if (
                    cfg["account_identifier"]
                    and value.get("metadata", {}).get("phone_number_id")
                    != cfg["account_identifier"]
                ):
                    raise HTTPException(403, "Wrong WhatsApp account")
                for m in value.get("messages", []):
                    kind = m.get("type", "text")
                    part = m.get(kind, {})
                    text = part.get("body") or part.get("caption") or ""
                    media = (
                        []
                        if kind == "text"
                        else [
                            {
                                "type": kind,
                                "provider_media_id": part.get("id"),
                                "note": "Retrieve through the hospital provider account; no public patient media URL is stored.",
                            }
                        ]
                    )
                    envelopes.append(
                        Envelope(
                            source_id=m["id"], sender=m["from"], body=text, media=media
                        )
                    )
    else:
        try:
            envelopes = [Envelope.model_validate(payload)]
        except ValueError:
            raise HTTPException(422, "Invalid report envelope")
    results = []
    for envelope in envelopes:
        results.append(await run_in_threadpool(capture, cfg, envelope))
    return {"received": True, "events": results}


async def telecom_payload(integration_id, request, provider):
    from starlette.concurrency import run_in_threadpool

    cfg, secret = await run_in_threadpool(configuration, integration_id)
    if cfg["provider"] != provider or cfg.get("adapter") != "africastalking":
        raise HTTPException(404, "Provider endpoint unavailable")
    # Africa's Talking callbacks can carry a provisioned token in the callback URL.
    # Access logging is disabled so query credentials and patient bodies are not logged.
    credential = request.headers.get("x-clinops-token") or request.query_params.get(
        "token", ""
    )
    if not hmac.compare_digest(credential, secret):
        log.warning("Telecom callback rejected: credential mismatch")
        raise HTTPException(403, "Invalid callback credential")
    raw = b""
    async for chunk in request.stream():
        raw += chunk
        if len(raw) > 32768:
            raise HTTPException(413, "Callback too large")
    from urllib.parse import parse_qs

    form = {
        k: v[0]
        for k, v in parse_qs(raw.decode("utf-8"), keep_blank_values=True).items()
    }
    return cfg, form


@router.post("/{integration_id}/sms")
async def sms_callback(integration_id: UUID, request: Request):
    from starlette.concurrency import run_in_threadpool

    cfg, form = await telecom_payload(integration_id, request, "sms")
    if cfg.get("public_address") and form.get("to") != cfg["public_address"]:
        log.warning("SMS callback rejected: receiving number mismatch")
        raise HTTPException(403, "Wrong receiving number")
    try:
        event = Envelope(
            source_id=form.get("id", ""),
            sender=form.get("from", ""),
            body=form.get("text", ""),
        )
        if not event.body.strip():
            raise ValueError()
    except ValueError:
        raise HTTPException(422, "Message ID, sender and text required")
    return await run_in_threadpool(capture, cfg, event)


@router.post("/{integration_id}/ussd")
async def ussd_callback(integration_id: UUID, request: Request):
    from starlette.concurrency import run_in_threadpool
    from portal.channels import ussd_screen

    cfg, form = await telecom_payload(integration_id, request, "ussd")
    if cfg.get("public_address") and form.get("serviceCode") != cfg["public_address"]:
        raise HTTPException(403, "Wrong USSD service")
    screen, report = ussd_screen(form.get("text", ""))
    if report:
        try:
            event = Envelope(
                source_id=form.get("sessionId", ""),
                sender=form.get("phoneNumber", ""),
                body=report["body"],
            )
        except ValueError:
            raise HTTPException(422, "Session and phone number required")
        result = await run_in_threadpool(
            capture, cfg, event, report["code"], report["urgent"]
        )
        screen = (
            "END Report received. Ref: "
            + result["receipt_id"][:8]
            + ". Your study team will review it. For urgent medical help, do not wait for a callback."
        )
    return Response(screen, media_type="text/plain")


@router.post("/{integration_id}/telegram")
async def telegram_callback(integration_id: UUID, request: Request):
    from starlette.concurrency import run_in_threadpool

    cfg, secret = await run_in_threadpool(configuration, integration_id)
    if cfg["provider"] != "telegram" or not hmac.compare_digest(
        request.headers.get("x-telegram-bot-api-secret-token", ""), secret
    ):
        raise HTTPException(403, "Invalid Telegram callback")
    raw = b""
    async for chunk in request.stream():
        raw += chunk
        if len(raw) > 256 * 1024:
            raise HTTPException(413, "Callback too large")
    try:
        payload = json.loads(raw)
    except ValueError:
        raise HTTPException(422, "Invalid JSON")
    msg = payload.get("message") or payload.get("edited_message")
    if not msg:
        return {"received": True, "ignored": True}
    if msg.get("chat", {}).get("type") != "private":
        return {"received": True, "ignored": True}
    media = []
    for kind in ("voice", "audio", "video", "document", "photo"):
        part = msg.get(kind)
        if part:
            part = part[-1] if isinstance(part, list) else part
            media.append(
                {
                    "type": kind,
                    "telegram_file_id": part["file_id"],
                    "filename": part.get("file_name", kind),
                    "mime_type": part.get("mime_type"),
                }
            )
    try:
        event = Envelope(
            source_id=str(payload["update_id"]),
            sender=str(msg["chat"]["id"]),
            body=msg.get("text") or msg.get("caption") or "",
            media=media,
        )
    except (ValueError, KeyError):
        raise HTTPException(422, "Invalid Telegram message")
    return await run_in_threadpool(capture, cfg, event)
