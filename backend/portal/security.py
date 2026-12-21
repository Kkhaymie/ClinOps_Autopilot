import hashlib
import base64
import json
from datetime import datetime
from dataclasses import dataclass
from typing import Annotated
from uuid import UUID
from fastapi import Depends, Header, HTTPException, Request
from database.client import supabase


@dataclass
class Identity:
    user_id: str
    membership: dict
    hospital: dict
    participant: dict | None
    site_ids: tuple[str, ...] = ()

    @property
    def site_scoped(self):
        return (
            self.role == "staff"
            and self.membership.get("access_scope", "site") == "site"
        )

    @property
    def organisation_id(self):
        return self.hospital_id

    @property
    def hospital_id(self):
        return self.hospital["id"]

    @property
    def member_id(self):
        return self.membership["id"]

    @property
    def role(self):
        return self.membership["role"]


def one(table, **filters):
    query = supabase.table(table).select("*")
    for key, value in filters.items():
        query = query.eq(key, str(value) if isinstance(value, UUID) else value)
    rows = query.limit(1).execute().data or []
    return rows[0] if rows else None


def limited(request: Request, purpose: str, limit: int = 20, seconds: int = 60):
    # Trust the socket peer, not arbitrary X-Forwarded-For headers. Configure
    # uvicorn's trusted proxy list at deployment when behind a reverse proxy.
    peer = request.client.host if request.client else "unknown"
    key = hashlib.sha256(f"{purpose}:{peer}".encode()).hexdigest()
    if (
        not supabase.rpc(
            "clinops_rate_limit", {"k": key, "max_hits": limit, "seconds": seconds}
        )
        .execute()
        .data
    ):
        raise HTTPException(
            429,
            "Too many attempts. Please try again shortly.",
            headers={"Retry-After": str(seconds)},
        )


def identity(
    authorization: Annotated[str, Header()] = "",
    x_organisation_id: Annotated[UUID | None, Header()] = None,
    x_hospital_id: Annotated[UUID | None, Header()] = None,
):
    if x_organisation_id and x_hospital_id and x_organisation_id != x_hospital_id:
        raise HTTPException(400, "Conflicting organisation headers")
    x_hospital_id = x_organisation_id or x_hospital_id
    if not x_hospital_id:
        raise HTTPException(422, "Select an organisation first")
    if not authorization.startswith("Bearer "):
        raise HTTPException(401, "Please sign in")
    try:
        user = supabase.auth.get_user(authorization[7:]).user
    except Exception:
        raise HTTPException(401, "Session expired. Please sign in again.")
    if not user:
        raise HTTPException(401, "Please sign in")
    hospital = one("clinops_hospitals", id=x_hospital_id, active=True)
    member = one(
        "clinops_memberships", hospital_id=x_hospital_id, user_id=user.id, active=True
    )
    if not hospital or not member:
        raise HTTPException(
            403, "This account does not belong to the selected organisation"
        )
    if member.get("session_valid_after"):
        try:
            encoded = authorization[7:].split(".")[1]
            claims = json.loads(
                base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4))
            )
            cutoff = datetime.fromisoformat(
                member["session_valid_after"].replace("Z", "+00:00")
            ).timestamp()
            if claims.get("iat", 0) < cutoff:
                raise ValueError("Session revoked")
        except (ValueError, KeyError, IndexError, TypeError):
            raise HTTPException(401, "Your credentials changed. Please sign in again.")
    participant = (
        one(
            "clinops_participants",
            membership_id=member["id"],
            hospital_id=x_hospital_id,
        )
        if member["role"] == "participant"
        else None
    )
    if member["role"] == "participant" and not participant:
        raise HTTPException(
            403, "Your participant registration is incomplete. Contact your care team."
        )
    assignments = (
        supabase.table("clinops_site_memberships")
        .select("site_id,clinops_sites!inner(active)")
        .eq("hospital_id", str(x_hospital_id))
        .eq("membership_id", member["id"])
        .eq("clinops_sites.active", True)
        .execute()
        .data
        or []
        if member["role"] == "staff" and member.get("access_scope", "site") == "site"
        else []
    )
    return Identity(
        str(user.id),
        member,
        hospital,
        participant,
        tuple(a["site_id"] for a in assignments),
    )


def ready(user: Identity = Depends(identity)):
    if user.membership["must_change_password"]:
        raise HTTPException(403, "Please change your temporary password first")
    return user


def staff(user: Identity = Depends(ready)):
    if user.role not in ("admin", "staff"):
        raise HTTPException(403, "Staff access required")
    return user


def admin(user: Identity = Depends(staff)):
    if user.role != "admin":
        raise HTTPException(403, "Organisation administrator access required")
    return user


def case_access(case_id: UUID | str, user: Identity):
    case = one("clinops_cases", id=str(case_id), hospital_id=user.hospital_id)
    if (
        not case
        or (user.site_scoped and case.get("site_id") not in user.site_ids)
        or (
            user.role == "participant"
            and case["participant_id"] != user.participant["id"]
        )
    ):
        raise HTTPException(404, "Report not found")
    return case


def public_hospital(h):
    return {
        **{"organisation_type": h.get("organisation_type", "research_organisation")},
        **{
            k: h[k]
            for k in (
                "id",
                "name",
                "entry_code",
                "city",
                "support_phone",
                "support_email",
                "emergency_message",
            )
        },
    }


def scoped(query, user: Identity, column="site_id"):
    if user.site_scoped:
        return query.in_(
            column, list(user.site_ids) or ["00000000-0000-0000-0000-000000000000"]
        )
    return query


def site_access(site_id, user: Identity, active=False):
    site = one("clinops_sites", id=str(site_id), hospital_id=user.hospital_id)
    if (
        not site
        or (active and not site["active"])
        or (user.site_scoped and site["id"] not in user.site_ids)
    ):
        raise HTTPException(404, "Research site not found")
    return site


def participant_access(participant_id, user: Identity):
    p = one(
        "clinops_participants", id=str(participant_id), hospital_id=user.hospital_id
    )
    if not p or (user.site_scoped and p.get("site_id") not in user.site_ids):
        raise HTTPException(404, "Participant not found")
    return p


def study_ids(user: Identity):
    if user.role == "participant":
        return [user.participant["trial_id"]]
    if not user.site_scoped:
        return None
    rows = (
        scoped(
            supabase.table("clinops_study_sites")
            .select("trial_id")
            .eq("hospital_id", user.hospital_id),
            user,
        )
        .execute()
        .data
        or []
    )
    return list({r["trial_id"] for r in rows}) or [
        "00000000-0000-0000-0000-000000000000"
    ]


def oversight(user: Identity = Depends(staff)):
    if user.site_scoped:
        raise HTTPException(403, "Organisation oversight access required")
    return user
