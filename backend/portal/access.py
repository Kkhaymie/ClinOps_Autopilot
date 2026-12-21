"""Password recovery and explicitly allowlisted platform-owner operations."""

import httpx
import hashlib
import logging
import os
import secrets
import smtplib
import ssl
from datetime import datetime, timezone
from email.message import EmailMessage
from urllib.parse import urlsplit, quote
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, ConfigDict
from supabase import create_client
from database.client import supabase
from portal.security import Identity, admin, limited, one

router = APIRouter(prefix="/api/v2", tags=["Account recovery and platform access"])
log = logging.getLogger("clinops.access")
RECOVERY_MESSAGE = "If this account is eligible, a recovery link will be sent to its registered contact email when email delivery is configured. Otherwise, contact your organisation administrator; a recovery request is recorded for eligible accounts."


def owner_ids():
    result = set()
    for value in os.getenv("CLINOPS_PLATFORM_OWNER_IDS", "").split(","):
        try:
            result.add(str(UUID(value.strip())))
        except ValueError:
            pass
    return result


def is_owner(user):
    return user.role == "admin" and user.user_id in owner_ids()


def owner(user: Identity = Depends(admin)):
    if not is_owner(user):
        raise HTTPException(403, "Platform-owner access is required")
    return user


@router.get("/platform/access")
def platform_access(user: Identity = Depends(admin)):
    return {"enabled": is_owner(user), "account_id": user.user_id}


@router.get("/platform/organisations")
def organisations(page: int = 1, search: str = "", user: Identity = Depends(owner)):
    if page < 1 or page > 10000 or len(search) > 100:
        raise HTTPException(422, "Invalid page or search")
    query = supabase.table("clinops_hospitals").select(
        "id,name,city,organisation_type,entry_code,active,created_at", count="exact"
    )
    if search.strip():
        query = query.ilike("name", "%" + search.strip() + "%")
    response = (
        query.order("name").order("id").range((page - 1) * 25, page * 25 - 1).execute()
    )
    rows = response.data or []
    admins = []
    if rows:
        admins = (
            supabase.table("clinops_memberships")
            .select(
                "id,hospital_id,login_name,full_name,contact_email,contact_phone,active,must_change_password"
            )
            .in_("hospital_id", [h["id"] for h in rows])
            .eq("role", "admin")
            .order("full_name")
            .execute()
            .data
            or []
        )
    return {
        "data": [
            {**h, "admins": [m for m in admins if m["hospital_id"] == h["id"]]}
            for h in rows
        ],
        "total": response.count or 0,
        "page": page,
        "page_size": 25,
    }


def reset_member(member, actor_id=None, owner_user_id=None):
    # Invalidate application access before changing credentials; failures fail closed.
    supabase.table("clinops_memberships").update(
        {
            "must_change_password": True,
            "session_valid_after": datetime.now(timezone.utc).isoformat(),
        }
    ).eq("user_id", member["user_id"]).execute()
    password = secrets.token_urlsafe(15)
    supabase.auth.admin.update_user_by_id(member["user_id"], {"password": password})
    supabase.table("clinops_audit").insert(
        {
            "hospital_id": member["hospital_id"],
            "actor_id": actor_id,
            "action": (
                "PLATFORM_ADMIN_PASSWORD_RESET" if owner_user_id else "PASSWORD_RESET"
            ),
            "details": {"membership_id": member["id"], "owner_user_id": owner_user_id},
        }
    ).execute()
    hospital = one("clinops_hospitals", id=member["hospital_id"])
    return {
        "login_name": member["login_name"],
        "temporary_password": password,
        "organisation_code": hospital["entry_code"],
        "must_change_password": True,
    }


@router.post(
    "/platform/organisations/{organisation_id}/admins/{member_id}/reset-password"
)
def owner_reset(
    organisation_id: UUID, member_id: UUID, user: Identity = Depends(owner)
):
    member = one(
        "clinops_memberships",
        id=member_id,
        hospital_id=organisation_id,
        role="admin",
        active=True,
    )
    if not member:
        raise HTTPException(404, "Active organisation administrator not found")
    return reset_member(member, owner_user_id=user.user_id)


class RecoveryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    organisation_id: UUID
    identifier: str = Field(min_length=1, max_length=200)


class RecoveryComplete(BaseModel):
    model_config = ConfigDict(extra="forbid")
    token_hash: str = Field(min_length=20, max_length=2048)
    password: str = Field(min_length=12, max_length=200)


def mail_config(hospital_id):
    if os.getenv("CLINOPS_RECOVERY_EMAIL_PROVIDER", "smtp").lower() == "resend":
        key = os.getenv("RESEND_API_KEY", "")
        sender = os.getenv("CLINOPS_RECOVERY_EMAIL_FROM", "")
        return (
            {"provider": "resend", "key": key, "from": sender}
            if key and sender
            else None
        )
    prefix = "CLINOPS_RECOVERY"
    fields = ("HOST", "USER", "PASSWORD", "FROM")
    values = {k.lower(): os.getenv(prefix + "_SMTP_" + k, "") for k in fields}
    values["port"] = os.getenv(prefix + "_SMTP_PORT", "587")
    if all(values[k.lower()] for k in fields):
        return values
    # Existing email connectors can provide SMTP delivery; reset links never enter
    # the ordinary outbox or message history where staff could read their tokens.
    connections = (
        supabase.table("clinops_integrations")
        .select("secret_env")
        .eq("hospital_id", hospital_id)
        .eq("provider", "email")
        .eq("adapter", "smtp")
        .eq("enabled", True)
        .limit(10)
        .execute()
        .data
        or []
    )
    for connection in connections:
        prefix = connection["secret_env"]
        values = {k.lower(): os.getenv(prefix + "_SMTP_" + k, "") for k in fields}
        values["port"] = os.getenv(prefix + "_SMTP_PORT", "587")
        if all(values[k.lower()] for k in fields):
            return values
    return None


def notify_recovery(member):
    # No secrets, passwords, or reset links in the staff-visible notification.
    hour = datetime.now(timezone.utc).strftime("%Y%m%d%H")
    supabase.table("clinops_notifications").upsert(
        {
            "hospital_id": member["hospital_id"],
            "title": "Password recovery requested",
            "body": "Verify the identity of account "
            + member["login_name"]
            + " before generating temporary credentials in Team & access or Participants.",
            "dedupe_key": "password-recovery:" + member["id"] + ":" + hour,
        },
        on_conflict="dedupe_key",
        ignore_duplicates=True,
    ).execute()


def send_recovery(member, config):
    address = (member.get("contact_email") or "").strip()
    if (
        not address
        or any(c.isspace() for c in address)
        or "@" not in address
        or address.endswith(".invalid")
    ):
        return False
    base = os.getenv(
        "CLINOPS_PUBLIC_URL", "https://clin-ops-autopilot.vercel.app"
    ).rstrip("/")
    parsed = urlsplit(base)
    if (
        parsed.scheme != "https"
        or not parsed.hostname
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
        or parsed.path
    ):
        raise ValueError("Configure a trusted HTTPS frontend origin for recovery")
    auth_user = supabase.auth.admin.get_user_by_id(member["user_id"]).user
    generated = supabase.auth.admin.generate_link(
        {"type": "recovery", "email": auth_user.email}
    )
    link = (
        base
        + "/recover-password#token_hash="
        + quote(generated.properties.hashed_token, safe="")
    )
    message = EmailMessage()
    message["Subject"] = "Reset your ClinOps password"
    message["From"], message["To"] = config["from"], address
    message.set_content(
        "A password reset was requested for your ClinOps account.\n\n"
        "Open this single-use link to choose a new password:\n"
        + link
        + "\n\nIf you did not request this, ignore this email. Do not share this link."
    )
    if config.get("provider") == "resend":
        with httpx.Client(
            timeout=15, follow_redirects=False, trust_env=False
        ) as client:
            response = client.post(
                "https://api.resend.com/emails",
                headers={"Authorization": "Bearer " + config["key"]},
                json={
                    "from": config["from"],
                    "to": [address],
                    "subject": str(message["Subject"]),
                    "text": message.get_content(),
                },
            )
            response.raise_for_status()
            if not response.json().get("id"):
                raise RuntimeError("Recovery email not accepted")
        return True
    with smtplib.SMTP(config["host"], int(config["port"]), timeout=15) as smtp:
        smtp.starttls(context=ssl.create_default_context())
        smtp.login(config["user"], config["password"])
        if smtp.send_message(message):
            raise RuntimeError("Recovery email not accepted")
    return True


@router.post("/password-recovery")
def request_recovery(body: RecoveryRequest, request: Request):
    limited(request, "password-recovery", 5, 900)
    hospital = one("clinops_hospitals", id=body.organisation_id, active=True)
    if not hospital:
        return {"message": RECOVERY_MESSAGE}
    identifier = body.identifier.strip().lower()
    member = one(
        "clinops_memberships",
        hospital_id=body.organisation_id,
        login_name=identifier,
        active=True,
    )
    if not member:
        matches = (
            supabase.table("clinops_memberships")
            .select("*")
            .eq("hospital_id", str(body.organisation_id))
            .eq("contact_email", identifier)
            .eq("active", True)
            .limit(2)
            .execute()
            .data
            or []
        )
        member = matches[0] if len(matches) == 1 else None
    if member:
        try:
            allowed = (
                supabase.rpc(
                    "clinops_rate_limit",
                    {
                        "k": hashlib.sha256(
                            ("password-recovery:" + member["user_id"]).encode()
                        ).hexdigest(),
                        "max_hits": 2,
                        "seconds": 3600,
                    },
                )
                .execute()
                .data
            )
            if not allowed:
                return {"message": RECOVERY_MESSAGE}
            notify_recovery(member)
            config = mail_config(member["hospital_id"])
            if config:
                send_recovery(member, config)
        except Exception as exc:
            # Same public result for account throttling, no email, and delivery errors.
            log.warning(
                "Recovery request requires staff assistance (%s)", type(exc).__name__
            )
    return {"message": RECOVERY_MESSAGE}


@router.post("/password-recovery/complete")
def complete_recovery(body: RecoveryComplete, request: Request):
    limited(request, "password-recovery-complete", 10, 900)
    client = create_client(
        os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    )
    try:
        result = client.auth.verify_otp(
            {"token_hash": body.token_hash, "type": "recovery"}
        )
    except Exception:
        raise HTTPException(
            400, "This recovery link is invalid or expired. Request a new one."
        )
    if not result.user or not result.session:
        raise HTTPException(
            400, "This recovery link is invalid or expired. Request a new one."
        )
    members = (
        supabase.table("clinops_memberships")
        .select("id,hospital_id")
        .eq("user_id", str(result.user.id))
        .eq("active", True)
        .limit(100)
        .execute()
        .data
        or []
    )
    if not members:
        raise HTTPException(
            400, "This recovery link is unavailable. Contact your organisation."
        )
    cutoff = datetime.now(timezone.utc).isoformat()
    # The actual update is filtered to the verified account, never a submitted ID.
    supabase.table("clinops_memberships").update({"session_valid_after": cutoff}).eq(
        "user_id", str(result.user.id)
    ).execute()
    client.auth.update_user({"password": body.password})
    supabase.table("clinops_memberships").update({"must_change_password": False}).eq(
        "user_id", str(result.user.id)
    ).execute()
    for member in members:
        supabase.table("clinops_audit").insert(
            {
                "hospital_id": member["hospital_id"],
                "actor_id": member["id"],
                "action": "PASSWORD_RECOVERED",
                "details": {},
            }
        ).execute()
    try:
        client.auth.sign_out({"scope": "global"})
    except Exception:
        log.warning("Recovery session revocation requires follow-up")
    return {"success": True}
