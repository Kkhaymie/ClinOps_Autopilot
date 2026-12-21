import hashlib
import json
import logging
import os
import secrets
from datetime import datetime, timezone
from pathlib import PurePath
from uuid import UUID, uuid4
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from supabase import create_client
from database.client import supabase
from portal.models import (
    Account,
    Decision,
    OrganisationInput,
    IntegrationInput,
    IntegrationDetails,
    Login,
    Report,
    StudyInput,
    Upload,
    SiteInput,
    MemberScopeInput,
)
from portal.security import (
    Identity,
    admin,
    case_access,
    identity,
    limited,
    one,
    public_hospital,
    ready,
    staff,
    scoped,
    site_access,
    participant_access,
    study_ids,
    oversight,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v2", tags=["Organisation platform"])
BUCKET = "clinops-private"


@router.get("/health")
def health():
    return {"status": "running", "version": 4}


@router.get("/organisation/{code}")
@router.get("/hospital/{code}", include_in_schema=False)
def hospital_entry(code: str, request: Request):
    limited(request, "entry", 30)
    h = one("clinops_hospitals", entry_code=code.strip().upper(), active=True)
    if not h:
        raise HTTPException(
            404,
            "Organisation code not recognised. Check the code provided by your care team.",
        )
    return public_hospital(h)


@router.post("/login")
def login(body: Login, request: Request):
    limited(request, "login", 10, 300)
    h = one("clinops_hospitals", id=body.hospital_id, active=True)
    # Hospital-scoped login aliases avoid requiring an email from every participant.
    m = one(
        "clinops_memberships",
        hospital_id=body.hospital_id,
        login_name=body.identifier.strip().lower(),
        active=True,
    )
    email = body.identifier.strip().lower()
    if m:
        try:
            email = supabase.auth.admin.get_user_by_id(m["user_id"]).user.email
        except Exception:
            email = "invalid@invalid.example"
    try:
        client = create_client(
            os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_ROLE_KEY"]
        )
        session = client.auth.sign_in_with_password(
            {"email": email, "password": body.password}
        ).session
        membership = (
            one(
                "clinops_memberships",
                hospital_id=body.hospital_id,
                user_id=session.user.id,
                active=True,
            )
            if session
            else None
        )
        if not h or not membership:
            if session:
                client.auth.sign_out()
            raise ValueError("Invalid account")
        return {
            "access_token": session.access_token,
            "refresh_token": session.refresh_token,
        }
    except Exception:
        raise HTTPException(401, "Sign-in details are incorrect for this organisation")


@router.get("/me")
def me(user: Identity = Depends(identity)):
    from portal.access import is_owner

    return {
        "account_id": user.user_id,
        "organisation": public_hospital(user.hospital),
        "hospital": public_hospital(user.hospital),
        "site_ids": list(user.site_ids),
        "site": (
            site_access(user.participant["site_id"], user) if user.participant else None
        ),
        "membership": {**user.membership, "platform_owner": is_owner(user)},
        "participant": user.participant,
    }


class PasswordInput(BaseModel):
    password: str = Field(min_length=12, max_length=200)


@router.post("/password")
def change_password(body: PasswordInput, user: Identity = Depends(identity)):
    supabase.auth.admin.update_user_by_id(user.user_id, {"password": body.password})
    supabase.table("clinops_memberships").update({"must_change_password": False}).eq(
        "id", user.member_id
    ).eq("hospital_id", user.hospital_id).execute()
    return {"success": True}


@router.get("/cases")
def cases(
    page: int = 1,
    state: str | None = None,
    priority: str | None = None,
    user: Identity = Depends(ready),
):
    if page < 1 or page > 10000:
        raise HTTPException(422, "Invalid page")
    q = (
        supabase.table("clinops_cases")
        .select(
            "*,clinops_participants(participant_code),clinops_trials(name),clinops_sites(name,site_code)",
            count="exact",
        )
        .eq("hospital_id", user.hospital_id)
    )
    q = scoped(q, user)
    if user.role == "participant":
        q = q.eq("participant_id", user.participant["id"])
    if state:
        q = q.eq("state", state)
    if priority == "urgent":
        q = q.lte("priority_rank", 1).not_.in_("state", ["CLOSED", "REJECTED"])
    if user.role != "participant":
        q = q.order("priority_rank")
    r = (
        q.order("first_received_at", desc=True)
        .range((page - 1) * 25, page * 25 - 1)
        .execute()
    )
    rows = r.data or []
    if user.role == "participant":
        rows = [
            {
                k: c.get(k)
                for k in ("id", "state", "created_at", "updated_at", "version")
            }
            for c in rows
        ]
    return {"data": rows, "total": r.count, "page": page}


@router.get("/cases/{case_id}")
def detail(case_id: UUID, user: Identity = Depends(ready)):
    ca = case_access(case_id, user)
    research_site = site_access(ca["site_id"], user)
    messages = (
        supabase.table("clinops_messages")
        .select("*,clinops_attachments(id,filename,content_type,size_bytes)")
        .eq("hospital_id", user.hospital_id)
        .eq("case_id", str(case_id))
        .order("created_at")
        .execute()
        .data
        or []
    )
    if user.role == "participant":
        ca = {
            k: ca.get(k)
            for k in (
                "id",
                "state",
                "created_at",
                "updated_at",
                "version",
                "participant_id",
            )
        }
        messages = [
            {
                k: m.get(k)
                for k in (
                    "id",
                    "direction",
                    "body",
                    "created_at",
                    "clinops_attachments",
                )
            }
            for m in messages
        ]
        audit = []
    else:
        audit = (
            supabase.table("clinops_audit")
            .select("*")
            .eq("hospital_id", user.hospital_id)
            .eq("case_id", str(case_id))
            .order("created_at")
            .execute()
            .data
            or []
        )
    deliveries = (
        []
        if user.role == "participant"
        else supabase.table("clinops_outbox")
        .select(
            "id,message_id,channel,body,purpose,state,delivery_status,provider_receipt,last_error,created_at"
        )
        .eq("hospital_id", user.hospital_id)
        .eq("case_id", str(case_id))
        .order("created_at")
        .execute()
        .data
        or []
    )
    return {
        "case": ca,
        "site": research_site,
        "messages": messages,
        "audit": audit,
        "deliveries": deliveries,
    }


@router.post("/reports", status_code=201)
def submit(body: Report, request: Request, user: Identity = Depends(ready)):
    limited(request, "report:" + user.member_id, 30, 3600)
    if user.role != "participant":
        raise HTTPException(403, "Use the participant workspace to submit a report")
    if not body.body.strip() and not body.attachment_ids:
        raise HTTPException(422, "Write a message or attach a file")
    if body.case_id:
        case_access(body.case_id, user)
    content = body.model_dump(mode="json", exclude={"idempotency_key"})
    fingerprint = hashlib.sha256(
        json.dumps(content, sort_keys=True).encode()
    ).hexdigest()
    try:
        r = supabase.rpc(
            "clinops_submit",
            {
                "h": user.hospital_id,
                "p": user.participant["id"],
                "actor": user.member_id,
                "c": str(body.case_id) if body.case_id else None,
                "text_body": body.body.strip(),
                "ch": "portal",
                "idem": str(body.idempotency_key),
                "fingerprint": fingerprint,
                "attachment_ids": [str(x) for x in body.attachment_ids],
            },
        ).execute()
    except Exception as e:
        if "Idempotency" in str(e):
            raise HTTPException(
                409, "This submission has already been used with different content"
            )
        if "Attachment" in str(e):
            raise HTTPException(
                409, "An attachment is unavailable. Please upload it again."
            )
        logger.exception("Report transaction failed")
        raise HTTPException(
            503,
            "Your report was not saved. Please retry; your message remains on this screen.",
        )
    return r.data


@router.post("/uploads")
def upload(body: Upload, request: Request, user: Identity = Depends(ready)):
    limited(request, "upload:" + user.member_id, 40, 3600)
    aid = str(uuid4())
    extensions = {
        "image/jpeg": ".jpg",
        "image/png": ".png",
        "image/webp": ".webp",
        "image/heic": ".heic",
        "application/pdf": ".pdf",
        "text/plain": ".txt",
    }
    suffix = extensions.get(
        body.content_type, "." + body.content_type.split("/")[1].replace("x-", "")
    )
    path = f"{user.hospital_id}/{user.member_id}/{aid}{suffix}"
    signed = supabase.storage.from_(BUCKET).create_signed_upload_url(path)
    supabase.table("clinops_attachments").insert(
        {
            "id": aid,
            "hospital_id": user.hospital_id,
            "uploaded_by": user.member_id,
            "storage_path": path,
            "filename": PurePath(body.filename).name,
            "content_type": body.content_type,
            "size_bytes": body.size_bytes,
        }
    ).execute()
    return {"id": aid, "path": path, "token": signed["token"]}


@router.post("/uploads/{attachment_id}/complete")
def upload_complete(attachment_id: UUID, user: Identity = Depends(ready)):
    f = one(
        "clinops_attachments",
        id=attachment_id,
        hospital_id=user.hospital_id,
        uploaded_by=user.member_id,
    )
    if not f:
        raise HTTPException(404, "Upload not found")
    folder, name = f["storage_path"].rsplit("/", 1)
    objects = supabase.storage.from_(BUCKET).list(folder, {"search": name})
    obj = next((x for x in objects if x.get("name") == name), None)
    if not obj or int((obj.get("metadata") or {}).get("size", 0)) != f["size_bytes"]:
        raise HTTPException(422, "Upload is incomplete or its size does not match")
    mime = (obj.get("metadata") or {}).get("mimetype", "").split(";")[0]
    if mime != f["content_type"]:
        raise HTTPException(422, "File type does not match the upload")
    supabase.table("clinops_attachments").update({"verified": True}).eq(
        "id", str(attachment_id)
    ).eq("hospital_id", user.hospital_id).execute()
    return {"success": True}


@router.get("/attachments/{attachment_id}")
def attachment(attachment_id: UUID, user: Identity = Depends(ready)):
    f = one("clinops_attachments", id=attachment_id, hospital_id=user.hospital_id)
    if not f or not f["message_id"]:
        raise HTTPException(404, "File not found")
    msg = one("clinops_messages", id=f["message_id"], hospital_id=user.hospital_id)
    case_access(msg["case_id"], user)
    signed = supabase.storage.from_(BUCKET).create_signed_url(f["storage_path"], 60)
    return {"url": signed.get("signedURL") or signed.get("signedUrl")}


@router.post("/cases/{case_id}/decision")
def decide(case_id: UUID, body: Decision, user: Identity = Depends(staff)):
    ca = case_access(case_id, user)
    if (
        body.assigned_to
        and not supabase.rpc(
            "clinops_member_can_site",
            {"h": user.hospital_id, "actor": str(body.assigned_to), "s": ca["site_id"]},
        )
        .execute()
        .data
    ):
        raise HTTPException(
            422, "Assign this case to a team member with access to its site"
        )
    changes = body.model_dump(
        mode="json", exclude_unset=True, exclude={"expected_version", "state", "reply"}
    )
    if body.regulatory_deadline and not (
        body.deadline_reason and body.deadline_rule_version
    ):
        raise HTTPException(
            422, "Record the reporting rule and reason for this deadline"
        )
    try:
        r = supabase.rpc(
            "clinops_transition",
            {
                "h": user.hospital_id,
                "c": str(case_id),
                "actor": user.member_id,
                "expected_version": body.expected_version,
                "new_state": body.state,
                "changes": changes,
                "reply": body.reply.strip(),
            },
        ).execute()
    except Exception as e:
        if "CASE_CONFLICT" in str(e):
            raise HTTPException(
                409,
                "Another person updated this case. Reload before making a decision.",
            )
        if any(
            x in str(e) for x in ("INVALID_TRANSITION", "required", "Invalid assignee")
        ):
            raise HTTPException(
                422,
                "This case action is not valid. Check the state, assessment, and review notes.",
            )
        raise
    return {"data": r.data}


@router.get("/stats")
def stats(user: Identity = Depends(staff)):
    return (
        supabase.rpc(
            "clinops_scope_summary", {"h": user.hospital_id, "actor": user.member_id}
        )
        .execute()
        .data["stats"]
    )


@router.get("/participants")
def participants(user: Identity = Depends(staff)):
    q = (
        supabase.table("clinops_participants")
        .select(
            "*,clinops_memberships(full_name,login_name,active),clinops_trials(name),clinops_sites(name,site_code)"
        )
        .eq("hospital_id", user.hospital_id)
    )
    return {
        "data": scoped(q, user).order("created_at", desc=True).limit(200).execute().data
    }


@router.get("/studies")
@router.get("/trials", include_in_schema=False)
def trials(user: Identity = Depends(ready)):
    q = supabase.table("clinops_trials").select("*").eq("hospital_id", user.hospital_id)
    ids = study_ids(user)
    if ids is not None:
        q = q.in_("id", ids)
    rows = q.order("name").execute().data or []
    links = (
        scoped(
            supabase.table("clinops_study_sites")
            .select("trial_id,site_id")
            .eq("hospital_id", user.hospital_id),
            user,
        )
        .execute()
        .data
        or []
    )
    for row in rows:
        row["site_ids"] = [
            link["site_id"] for link in links if link["trial_id"] == row["id"]
        ]
    return {"data": rows}


@router.post("/studies", status_code=201)
@router.post("/trials", status_code=201, include_in_schema=False)
def create_trial(body: StudyInput, user: Identity = Depends(admin)):
    for site in body.site_ids:
        site_access(site, user, active=True)
    return {
        "data": supabase.rpc(
            "clinops_create_study",
            {
                "h": user.hospital_id,
                "actor": user.member_id,
                "data": body.model_dump(mode="json", exclude={"site_ids"}),
                "sites": [str(i) for i in body.site_ids],
            },
        )
        .execute()
        .data
    }


@router.get("/members")
def members(user: Identity = Depends(staff)):
    q = (
        supabase.table("clinops_memberships")
        .select("id,role,full_name,login_name,active,access_scope,created_at")
        .eq("hospital_id", user.hospital_id)
    )
    if user.site_scoped:
        assignments = (
            scoped(
                supabase.table("clinops_site_memberships")
                .select("membership_id")
                .eq("hospital_id", user.hospital_id),
                user,
            )
            .execute()
            .data
            or []
        )
        people = (
            scoped(
                supabase.table("clinops_participants")
                .select("membership_id")
                .eq("hospital_id", user.hospital_id),
                user,
            )
            .execute()
            .data
            or []
        )
        ids = list(
            {r["membership_id"] for r in assignments + people} | {user.member_id}
        )
        q = q.or_(
            "id.in.(" + ",".join(ids) + "),role.eq.admin,access_scope.eq.organisation"
        )
    rows = q.order("created_at", desc=True).execute().data or []
    assignments = (
        scoped(
            supabase.table("clinops_site_memberships")
            .select("membership_id,site_id")
            .eq("hospital_id", user.hospital_id),
            user,
        )
        .execute()
        .data
        or []
    )
    for row in rows:
        row["site_ids"] = [
            a["site_id"] for a in assignments if a["membership_id"] == row["id"]
        ]
    return {"data": rows}


@router.post("/accounts", status_code=201)
def account(body: Account, user: Identity = Depends(staff)):
    if body.role != "participant" and user.role != "admin":
        raise HTTPException(403, "Only organisation admins can create staff accounts")
    if body.role == "participant" and (
        not body.trial_id
        or not one(
            "clinops_trials",
            id=body.trial_id,
            hospital_id=user.hospital_id,
            active=True,
        )
    ):
        raise HTTPException(422, "Choose an active trial in this organisation")
    if body.role == "participant":
        if not body.site_id:
            raise HTTPException(422, "Choose the participant’s research site")
        site_access(body.site_id, user, active=True)
        if not one(
            "clinops_study_sites",
            hospital_id=user.hospital_id,
            trial_id=body.trial_id,
            site_id=body.site_id,
        ):
            raise HTTPException(
                422, "This research site is not connected to the selected study"
            )
    if body.role == "staff":
        if body.access_scope == "site" and not body.site_ids:
            raise HTTPException(
                422, "Assign at least one research site to this staff member"
            )
        for site in body.site_ids:
            site_access(site, user, active=True)
    alias = body.login_name.lower()
    if one("clinops_memberships", hospital_id=user.hospital_id, login_name=alias):
        raise HTTPException(409, "This login name is already in use")
    password = secrets.token_urlsafe(15)
    email = f"{uuid4().hex}@participants.clinops.invalid"
    created = supabase.auth.admin.create_user(
        {"email": email, "password": password, "email_confirm": True}
    ).user
    try:
        member = (
            supabase.table("clinops_memberships")
            .insert(
                {
                    "hospital_id": user.hospital_id,
                    "user_id": str(created.id),
                    "role": body.role,
                    "access_scope": (
                        "organisation"
                        if body.role == "admin"
                        else body.access_scope if body.role == "staff" else "site"
                    ),
                    "full_name": body.full_name,
                    "login_name": alias,
                    "contact_email": body.email,
                    "contact_phone": body.phone,
                }
            )
            .execute()
            .data[0]
        )
        if body.role == "participant":
            supabase.table("clinops_participants").insert(
                {
                    "hospital_id": user.hospital_id,
                    "membership_id": member["id"],
                    "trial_id": str(body.trial_id),
                    "site_id": str(body.site_id),
                    "participant_code": alias.upper(),
                    "email": body.email,
                    "phone": body.phone,
                    "language": body.language,
                    "telegram_id": body.telegram_id,
                }
            ).execute()
        if body.role == "staff":
            supabase.rpc(
                "clinops_set_member_scope",
                {
                    "h": user.hospital_id,
                    "actor": user.member_id,
                    "target": member["id"],
                    "scope": body.access_scope,
                    "sites": [str(i) for i in body.site_ids],
                },
            ).execute()
        supabase.table("clinops_audit").insert(
            {
                "hospital_id": user.hospital_id,
                "actor_id": user.member_id,
                "action": "ACCOUNT_CREATED",
                "details": {"membership_id": member["id"], "role": body.role},
            }
        ).execute()
    except Exception as error:
        logger.error("Account creation failed: %s", type(error).__name__)
        supabase.auth.admin.delete_user(str(created.id))
        raise HTTPException(
            503, "Account creation failed and was rolled back. Please retry."
        )
    return {
        "login_name": alias,
        "temporary_password": password,
        "organisation_code": user.hospital["entry_code"],
        "hospital_code": user.hospital["entry_code"],
        "must_change_password": True,
    }


@router.post("/members/{member_id}/deactivate")
def deactivate(member_id: UUID, user: Identity = Depends(admin)):
    m = one("clinops_memberships", id=member_id, hospital_id=user.hospital_id)
    if not m:
        raise HTTPException(404, "Account not found")
    if m["id"] == user.member_id:
        raise HTTPException(422, "You cannot deactivate your own account")
    if m["role"] == "admin":
        n = (
            supabase.table("clinops_memberships")
            .select("id", count="exact")
            .eq("hospital_id", user.hospital_id)
            .eq("role", "admin")
            .eq("active", True)
            .execute()
            .count
        )
        if n <= 1:
            raise HTTPException(422, "Keep at least one active hospital administrator")
    supabase.rpc(
        "clinops_deactivate",
        {"h": user.hospital_id, "target": str(member_id), "actor": user.member_id},
    ).execute()
    return {"success": True}


@router.post("/members/{member_id}/reset-password")
def reset(member_id: UUID, user: Identity = Depends(staff)):
    m = one(
        "clinops_memberships", id=member_id, hospital_id=user.hospital_id, active=True
    )
    if not m or (user.role == "staff" and m["role"] != "participant"):
        raise HTTPException(404, "Account not found")
    if user.role == "staff":
        p = one(
            "clinops_participants", membership_id=m["id"], hospital_id=user.hospital_id
        )
        if not p:
            raise HTTPException(404, "Participant not found")
        participant_access(p["id"], user)
    password = secrets.token_urlsafe(15)
    supabase.auth.admin.update_user_by_id(m["user_id"], {"password": password})
    supabase.table("clinops_memberships").update(
        {
            "must_change_password": True,
            "session_valid_after": datetime.now(timezone.utc).isoformat(),
        }
    ).eq("id", str(member_id)).eq("hospital_id", user.hospital_id).execute()
    return {
        "login_name": m["login_name"],
        "temporary_password": password,
        "organisation_code": user.hospital["entry_code"],
        "hospital_code": user.hospital["entry_code"],
    }


@router.patch("/organisation")
@router.patch("/hospital", include_in_schema=False)
def edit_hospital(body: OrganisationInput, user: Identity = Depends(admin)):
    return public_hospital(
        supabase.table("clinops_hospitals")
        .update(body.model_dump())
        .eq("id", user.hospital_id)
        .execute()
        .data[0]
    )


@router.post("/organisation/rotate-code")
@router.post("/hospital/rotate-code", include_in_schema=False)
def rotate_code(user: Identity = Depends(admin)):
    code = secrets.token_hex(4).upper()
    return public_hospital(
        supabase.table("clinops_hospitals")
        .update({"entry_code": code})
        .eq("id", user.hospital_id)
        .execute()
        .data[0]
    )


@router.get("/integrations")
def integrations(user: Identity = Depends(admin)):
    rows = (
        supabase.table("clinops_integrations")
        .select("*")
        .eq("hospital_id", user.hospital_id)
        .execute()
        .data
        or []
    )
    for r in rows:
        from portal.channels import settings

        r.update(settings(r))
    return {"data": rows}


@router.post("/integrations", status_code=201)
def add_integration(body: IntegrationInput, user: Identity = Depends(admin)):
    # Env reference, not a credential. Credentials are provisioned by the operator.
    allowed_prefix = f"CLINOPS_{user.hospital_id.replace('-', '').upper()}_"
    if not body.secret_env.startswith(allowed_prefix):
        raise HTTPException(
            422,
            f"Use a organisation-specific secret reference beginning {allowed_prefix}",
        )
    if body.site_id:
        site_access(body.site_id, user, active=True)
    combinations = {
        "meta": {"whatsapp"},
        "telegram": {"telegram"},
        "africastalking": {"sms", "ussd"},
        "smtp": {"email"},
        "gateway": {"email", "whatsapp", "telegram", "sms", "voice"},
    }
    if body.provider not in combinations[body.adapter]:
        raise HTTPException(
            422, "Choose an adapter compatible with the selected channel"
        )
    from portal.channels import settings

    if body.enabled and not settings(body.model_dump())["configured"]:
        raise HTTPException(
            422, "Provision the integration secret on the server before enabling it"
        )
    return {
        "data": supabase.table("clinops_integrations")
        .insert({"hospital_id": user.hospital_id, **body.model_dump(mode="json")})
        .execute()
        .data[0]
    }


@router.patch("/integrations/{integration_id}")
def edit_integration(
    integration_id: UUID, body: IntegrationDetails, user: Identity = Depends(admin)
):
    values = {
        "label": body.label.strip(),
        "public_address": body.public_address.strip(),
    }
    if len(values["label"]) < 2:
        raise HTTPException(422, "Enter a connection name of at least two characters")
    rows = (
        supabase.table("clinops_integrations")
        .update(values)
        .eq("id", str(integration_id))
        .eq("hospital_id", user.hospital_id)
        .execute()
        .data
    )
    if not rows:
        raise HTTPException(404, "Integration not found")
    supabase.table("clinops_audit").insert(
        {
            "hospital_id": user.hospital_id,
            "actor_id": user.member_id,
            "action": "INTEGRATION_DETAILS_UPDATED",
            "details": {"integration_id": str(integration_id), "fields": list(values)},
        }
    ).execute()
    return {"success": True}


@router.post("/integrations/{integration_id}/toggle")
def toggle_integration(integration_id: UUID, user: Identity = Depends(admin)):
    r = one("clinops_integrations", id=integration_id, hospital_id=user.hospital_id)
    if not r:
        raise HTTPException(404, "Integration not found")
    from portal.channels import settings

    if not r["enabled"] and not settings(r)["configured"]:
        raise HTTPException(422, "Provision the integration secret first")
    supabase.table("clinops_integrations").update({"enabled": not r["enabled"]}).eq(
        "id", str(integration_id)
    ).eq("hospital_id", user.hospital_id).execute()
    return {"success": True}


@router.get("/operations")
def operations(user: Identity = Depends(staff)):
    result = {}
    result["notifications"] = (
        scoped(
            supabase.table("clinops_notifications")
            .select("*")
            .eq("hospital_id", user.hospital_id),
            user,
        )
        .order("created_at", desc=True)
        .limit(30)
        .execute()
        .data
        or []
    )
    for table, key in [("clinops_jobs", "jobs"), ("clinops_outbox", "deliveries")]:
        result[key] = (
            scoped(
                supabase.table(table)
                .select("id,case_id,state,attempts,last_error,created_at")
                .eq("hospital_id", user.hospital_id),
                user,
            )
            .in_("state", ["pending", "running", "failed"])
            .order("created_at", desc=True)
            .limit(100)
            .execute()
            .data
            or []
        )
    result["unmatched"] = (
        scoped(
            supabase.table("clinops_unmatched")
            .select(
                "id,sender,body,media,state,last_error,created_at,integration_id,site_id"
            )
            .eq("hospital_id", user.hospital_id),
            user,
        )
        .eq("resolved", False)
        .limit(100)
        .execute()
        .data
        or []
    )
    return result


class LinkReport(BaseModel):
    participant_id: UUID


@router.post("/unmatched/{report_id}/link")
def link_unmatched(report_id: UUID, body: LinkReport, user: Identity = Depends(staff)):
    r = one("clinops_unmatched", id=report_id, hospital_id=user.hospital_id)
    p = one(
        "clinops_participants", id=body.participant_id, hospital_id=user.hospital_id
    )
    if not r or not p or (user.site_scoped and r.get("site_id") not in user.site_ids):
        raise HTTPException(404, "Report or participant not found")
    participant_access(p["id"], user)
    if r.get("site_id") and r["site_id"] != p["site_id"]:
        raise HTTPException(
            422, "This report came through a different research site connection"
        )
    if r["resolved"] or r["state"] == "running":
        raise HTTPException(
            409, "This report has already been linked or is currently processing"
        )
    supabase.rpc(
        "clinops_link_ingress",
        {
            "h": user.hospital_id,
            "record_id": str(report_id),
            "p": str(body.participant_id),
            "actor": user.member_id,
        },
    ).execute()
    return {"queued": True}


@router.get("/signals")
def signals(user: Identity = Depends(oversight)):
    return {
        "data": supabase.table("clinops_signals")
        .select("*")
        .eq("hospital_id", user.hospital_id)
        .order("updated_at", desc=True)
        .limit(100)
        .execute()
        .data
    }


class SignalDecision(BaseModel):
    state: str = Field(pattern="^(OPEN|INVESTIGATING|DISMISSED|CLOSED)$")
    notes: str = Field(min_length=1, max_length=5000)


@router.post("/signals/{signal_id}")
def signal_decision(
    signal_id: UUID, body: SignalDecision, user: Identity = Depends(oversight)
):
    r = (
        supabase.table("clinops_signals")
        .update(
            {**body.model_dump(), "updated_at": datetime.now(timezone.utc).isoformat()}
        )
        .eq("id", str(signal_id))
        .eq("hospital_id", user.hospital_id)
        .execute()
        .data
    )
    if not r:
        raise HTTPException(404, "Signal not found")
    supabase.table("clinops_audit").insert(
        {
            "hospital_id": user.hospital_id,
            "actor_id": user.member_id,
            "action": "SIGNAL_REVIEW",
            "details": {"signal_id": str(signal_id), **body.model_dump()},
        }
    ).execute()
    return {"data": r[0]}


@router.post("/jobs/{job_id}/retry")
def retry_job(job_id: UUID, user: Identity = Depends(staff)):
    job = one("clinops_jobs", id=job_id, hospital_id=user.hospital_id)
    if not job:
        raise HTTPException(404, "Job not found")
    case_access(job["case_id"], user)
    r = (
        supabase.table("clinops_jobs")
        .update(
            {
                "state": "pending",
                "attempts": 0,
                "available_at": datetime.now(timezone.utc).isoformat(),
                "lease_token": None,
                "last_error": None,
            }
        )
        .eq("hospital_id", user.hospital_id)
        .eq("id", str(job_id))
        .eq("state", "failed")
        .execute()
        .data
    )
    if not r:
        raise HTTPException(409, "Only failed jobs can be retried")
    return {"success": True}


@router.get("/analytics")
def analytics(user: Identity = Depends(staff)):
    return (
        supabase.rpc(
            "clinops_scope_summary", {"h": user.hospital_id, "actor": user.member_id}
        )
        .execute()
        .data["analytics"]
    )


@router.get("/deadlines")
def deadlines(user: Identity = Depends(staff)):
    q = (
        supabase.table("clinops_cases")
        .select(
            "id,state,regulatory_deadline,deadline_reason,deadline_rule_version,clinops_trials(name),clinops_sites(name)"
        )
        .eq("hospital_id", user.hospital_id)
    )
    return {
        "data": scoped(q, user)
        .not_.is_("regulatory_deadline", "null")
        .not_.in_("state", ["CLOSED", "REJECTED", "SUBMITTED"])
        .order("regulatory_deadline")
        .limit(200)
        .execute()
        .data
    }


class RetryQueueInput(BaseModel):
    confirmed_not_accepted: bool = False


@router.post("/queues/{queue}/{record_id}/retry")
def retry_delivery(
    queue: str,
    record_id: UUID,
    body: RetryQueueInput | None = None,
    user: Identity = Depends(staff),
):
    tables = {"deliveries": "clinops_outbox", "ingress": "clinops_unmatched"}
    if queue not in tables:
        raise HTTPException(404, "Queue not found")
    record = one(tables[queue], id=record_id, hospital_id=user.hospital_id)
    if not record or (user.site_scoped and record.get("site_id") not in user.site_ids):
        raise HTTPException(404, "Record not found")
    if queue == "deliveries":
        current = one("clinops_outbox", id=record_id, hospital_id=user.hospital_id)
        if (
            current
            and current.get("delivery_status") == "unknown"
            and not (body and body.confirmed_not_accepted)
        ):
            raise HTTPException(
                422,
                "Check the provider first. Confirm it did not accept this message before retrying.",
            )
    rows = (
        supabase.table(tables[queue])
        .update(
            {
                **({"delivery_status": "queued"} if queue == "deliveries" else {}),
                "state": "pending",
                "attempts": 0,
                "available_at": datetime.now(timezone.utc).isoformat(),
                "lease_until": None,
                "lease_token": None,
                "last_error": None,
            }
        )
        .eq("hospital_id", user.hospital_id)
        .eq("id", str(record_id))
        .eq("state", "failed")
        .execute()
        .data
    )
    if not rows:
        raise HTTPException(409, "Only failed records can be retried")
    return {"success": True}


class StaffReport(Report):
    participant_id: UUID


@router.post("/staff-reports", status_code=201)
def staff_submit(body: StaffReport, request: Request, user: Identity = Depends(staff)):
    limited(request, "staff-report:" + user.member_id, 60, 3600)
    p = one(
        "clinops_participants", id=body.participant_id, hospital_id=user.hospital_id
    )
    if not p:
        raise HTTPException(404, "Participant not found")
    participant_access(p["id"], user)
    if body.case_id:
        ca = case_access(body.case_id, user)
        if ca["participant_id"] != p["id"]:
            raise HTTPException(422, "Case belongs to another participant")
    if not body.body.strip() and not body.attachment_ids:
        raise HTTPException(422, "Write a message or attach a file")
    fingerprint = hashlib.sha256(
        json.dumps(
            body.model_dump(mode="json", exclude={"idempotency_key"}), sort_keys=True
        ).encode()
    ).hexdigest()
    return (
        supabase.rpc(
            "clinops_submit",
            {
                "h": user.hospital_id,
                "p": p["id"],
                "actor": user.member_id,
                "c": str(body.case_id) if body.case_id else None,
                "text_body": body.body.strip(),
                "ch": "staff-import",
                "idem": str(body.idempotency_key),
                "fingerprint": fingerprint,
                "attachment_ids": [str(x) for x in body.attachment_ids],
            },
        )
        .execute()
        .data
    )


@router.get("/cases/{case_id}/export")
def export_case(case_id: UUID, user: Identity = Depends(staff)):
    data = detail(case_id, user)
    supabase.table("clinops_audit").insert(
        {
            "hospital_id": user.hospital_id,
            "actor_id": user.member_id,
            "case_id": str(case_id),
            "action": "CASE_EXPORTED",
            "details": {"version": data["case"]["version"]},
        }
    ).execute()
    return {
        "schema_version": 4,
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "organisation_name": user.hospital["name"],
        **data,
    }


@router.get("/reporting-channels")
def reporting_channels(user: Identity = Depends(ready)):
    rows = (
        supabase.table("clinops_integrations")
        .select(
            "id,provider,label,public_address,adapter,secret_env,account_identifier,site_id"
        )
        .eq("hospital_id", user.hospital_id)
        .eq("enabled", True)
        .execute()
        .data
        or []
    )
    from portal.channels import settings

    if user.role == "participant":
        rows = [
            r
            for r in rows
            if not r.get("site_id") or r["site_id"] == user.participant["site_id"]
        ]
    elif user.site_scoped:
        rows = [
            r for r in rows if not r.get("site_id") or r["site_id"] in user.site_ids
        ]
    return {
        "data": [
            {k: r[k] for k in ("id", "provider", "label", "public_address")}
            for r in rows
            if r["public_address"] and settings(r)["configured"]
        ]
    }


class ReplyInput(BaseModel):
    expected_version: int = Field(ge=1)
    body: str = Field(min_length=1, max_length=10000)


@router.post("/cases/{case_id}/reply")
def send_reply(case_id: UUID, body: ReplyInput, user: Identity = Depends(staff)):
    case_access(case_id, user)
    try:
        result = (
            supabase.rpc(
                "clinops_save_reply",
                {
                    "h": user.hospital_id,
                    "c": str(case_id),
                    "actor": user.member_id,
                    "expected_version": body.expected_version,
                    "reply": body.body.strip(),
                },
            )
            .execute()
            .data
        )
    except Exception as e:
        if "CASE_CONFLICT" in str(e):
            raise HTTPException(409, "Case changed. Refresh before sending your reply.")
        raise
    return {"message_id": result, "saved": True}


class AlertSubscription(BaseModel):
    integration_id: UUID
    destination: str = Field(min_length=1, max_length=200)
    consent: bool
    enabled: bool = True


@router.get("/alert-subscriptions")
def subscriptions(user: Identity = Depends(staff)):
    channels = (
        supabase.table("clinops_integrations")
        .select("id,label,provider,enabled,site_id")
        .eq("hospital_id", user.hospital_id)
        .in_("provider", ["email", "whatsapp", "telegram"])
        .execute()
        .data
        or []
    )
    rows = (
        supabase.table("clinops_alert_subscriptions")
        .select("*")
        .eq("hospital_id", user.hospital_id)
        .eq("membership_id", user.member_id)
        .execute()
        .data
        or []
    )
    if user.site_scoped:
        channels = [
            c for c in channels if not c.get("site_id") or c["site_id"] in user.site_ids
        ]
    return {"data": rows, "channels": channels}


@router.post("/alert-subscriptions")
def subscribe(body: AlertSubscription, user: Identity = Depends(staff)):
    cfg = one(
        "clinops_integrations", id=body.integration_id, hospital_id=user.hospital_id
    )
    if not cfg or cfg["provider"] not in ("email", "whatsapp", "telegram"):
        raise HTTPException(422, "Choose a hospital alert channel")
    if cfg.get("site_id") and user.site_scoped and cfg["site_id"] not in user.site_ids:
        raise HTTPException(404, "Alert channel not found")
    if not body.consent:
        raise HTTPException(422, "Consent is required for external notifications")
    import re

    destination = body.destination.strip()
    patterns = {
        "email": r"[^\s@]+@[^\s@]+\.[^\s@]+",
        "whatsapp": r"\+[1-9][0-9]{6,14}",
        "telegram": r"[0-9]{1,20}",
    }
    if not re.fullmatch(patterns[cfg["provider"]], destination):
        raise HTTPException(
            422,
            "Use a valid email, +country-code phone number, or private Telegram chat ID",
        )
    data = {
        "hospital_id": user.hospital_id,
        "membership_id": user.member_id,
        "integration_id": str(body.integration_id),
        "destination": destination,
        "enabled": body.enabled,
        "consented_at": datetime.now(timezone.utc).isoformat(),
    }
    supabase.table("clinops_alert_subscriptions").upsert(
        data, on_conflict="membership_id,integration_id"
    ).execute()
    return {"saved": True}


class GuidanceInput(BaseModel):
    trial_id: UUID
    title: str = Field(min_length=2, max_length=150)
    body: str = Field(min_length=10, max_length=5000)
    version: str = Field(min_length=1, max_length=100)
    clinical_approval_confirmed: bool


@router.get("/guidance")
def guidance(trial_id: UUID | None = None, user: Identity = Depends(staff)):
    query = (
        supabase.table("clinops_guidance")
        .select("*")
        .eq("hospital_id", user.hospital_id)
        .eq("active", True)
    )
    ids = study_ids(user)
    if ids is not None:
        query = query.in_("trial_id", ids)
    if trial_id:
        query = query.eq("trial_id", str(trial_id))
    return {"data": query.order("approved_at", desc=True).execute().data or []}


@router.post("/guidance")
def add_guidance(body: GuidanceInput, user: Identity = Depends(admin)):
    if not body.clinical_approval_confirmed:
        raise HTTPException(
            422, "Confirm that the study clinical lead approved this wording"
        )
    if not one("clinops_trials", id=body.trial_id, hospital_id=user.hospital_id):
        raise HTTPException(404, "Study not found")
    data = body.model_dump(mode="json", exclude={"clinical_approval_confirmed"})
    return {
        "data": supabase.table("clinops_guidance")
        .insert(
            {**data, "hospital_id": user.hospital_id, "approved_by": user.member_id}
        )
        .execute()
        .data[0]
    }


@router.post("/guidance/{guidance_id}/retire")
def retire_guidance(guidance_id: UUID, user: Identity = Depends(admin)):
    row = one("clinops_guidance", id=guidance_id, hospital_id=user.hospital_id)
    if not row:
        raise HTTPException(404, "Guidance not found")
    supabase.table("clinops_guidance").update({"active": False}).eq(
        "id", str(guidance_id)
    ).eq("hospital_id", user.hospital_id).execute()
    return {"saved": True}


@router.get("/sites")
def sites(user: Identity = Depends(ready)):
    query = (
        supabase.table("clinops_sites").select("*").eq("hospital_id", user.hospital_id)
    )
    if user.role == "participant":
        query = query.eq("id", user.participant["site_id"])
    return {"data": scoped(query, user).order("name").execute().data or []}


@router.post("/sites", status_code=201)
def add_site(body: SiteInput, user: Identity = Depends(admin)):
    values = {
        **body.model_dump(),
        "hospital_id": user.hospital_id,
        "site_code": body.site_code.upper(),
    }
    if one(
        "clinops_sites", hospital_id=user.hospital_id, site_code=values["site_code"]
    ):
        raise HTTPException(409, "This site code is already in use")
    row = supabase.table("clinops_sites").insert(values).execute().data[0]
    supabase.table("clinops_audit").insert(
        {
            "hospital_id": user.hospital_id,
            "actor_id": user.member_id,
            "action": "SITE_CREATED",
            "details": {"site_id": row["id"]},
        }
    ).execute()
    return {"data": row}


@router.post("/sites/{site_id}")
def edit_site(site_id: UUID, body: SiteInput, user: Identity = Depends(admin)):
    current = site_access(site_id, user)
    if not body.active:
        if (
            current["is_primary"]
            or supabase.table("clinops_participants")
            .select("id", count="exact")
            .eq("hospital_id", user.hospital_id)
            .eq("site_id", str(site_id))
            .limit(1)
            .execute()
            .count
        ):
            raise HTTPException(
                409, "Keep the primary site and sites with enrolled participants active"
            )
    row = (
        supabase.table("clinops_sites")
        .update({**body.model_dump(), "site_code": body.site_code.upper()})
        .eq("id", str(site_id))
        .eq("hospital_id", user.hospital_id)
        .execute()
        .data[0]
    )
    supabase.table("clinops_audit").insert(
        {
            "hospital_id": user.hospital_id,
            "actor_id": user.member_id,
            "action": "SITE_UPDATED",
            "details": {"site_id": str(site_id)},
        }
    ).execute()
    return {"data": row}


@router.post("/members/{member_id}/scope")
def member_scope(
    member_id: UUID, body: MemberScopeInput, user: Identity = Depends(admin)
):
    target = one("clinops_memberships", id=member_id, hospital_id=user.hospital_id)
    if not target or target["role"] != "staff":
        raise HTTPException(404, "Staff member not found")
    for site in body.site_ids:
        site_access(site, user, active=True)
    if body.access_scope == "site" and not body.site_ids:
        raise HTTPException(422, "Assign at least one site")
    supabase.rpc(
        "clinops_set_member_scope",
        {
            "h": user.hospital_id,
            "actor": user.member_id,
            "target": str(member_id),
            "scope": body.access_scope,
            "sites": [str(i) for i in body.site_ids],
        },
    ).execute()
    return {"saved": True}


class StudySiteInput(BaseModel):
    site_id: UUID


@router.post("/studies/{study_id}/sites")
def connect_study_site(
    study_id: UUID, body: StudySiteInput, user: Identity = Depends(admin)
):
    if not one("clinops_trials", id=study_id, hospital_id=user.hospital_id):
        raise HTTPException(404, "Study not found")
    site_access(body.site_id, user, active=True)
    supabase.table("clinops_study_sites").upsert(
        {
            "hospital_id": user.hospital_id,
            "trial_id": str(study_id),
            "site_id": str(body.site_id),
        },
        on_conflict="trial_id,site_id",
    ).execute()
    supabase.table("clinops_audit").insert(
        {
            "hospital_id": user.hospital_id,
            "actor_id": user.member_id,
            "action": "STUDY_SITE_CONNECTED",
            "details": {"study_id": str(study_id), "site_id": str(body.site_id)},
        }
    ).execute()
    return {"saved": True}
