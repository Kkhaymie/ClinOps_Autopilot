"""Provision one research organisation and its first administrator. No public signup endpoint."""

import argparse
import getpass
import secrets
from uuid import uuid4
from database.client import supabase


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--organisation", "--hospital", dest="organisation", required=True
    )
    parser.add_argument(
        "--organisation-type",
        choices=[
            "research_organisation",
            "sponsor",
            "cro",
            "academic",
            "site_network",
            "other",
        ],
        default="research_organisation",
    )
    parser.add_argument("--city", default="")
    parser.add_argument("--admin-name", required=True)
    parser.add_argument("--login", required=True)
    args = parser.parse_args()
    password = getpass.getpass("Temporary password (at least 12 characters): ")
    if len(password) < 12:
        parser.error("Password must contain at least 12 characters")
    hid = str(uuid4())
    code = secrets.token_hex(4).upper()
    uid = None
    try:
        supabase.table("clinops_hospitals").insert(
            {
                "id": hid,
                "name": args.organisation,
                "city": args.city,
                "entry_code": code,
                "organisation_type": args.organisation_type,
            }
        ).execute()
        uid = str(
            supabase.auth.admin.create_user(
                {
                    "email": uuid4().hex + "@staff.clinops.invalid",
                    "password": password,
                    "email_confirm": True,
                }
            ).user.id
        )
        member = (
            supabase.table("clinops_memberships")
            .insert(
                {
                    "hospital_id": hid,
                    "user_id": uid,
                    "role": "admin",
                    "full_name": args.admin_name,
                    "login_name": args.login.lower(),
                    "must_change_password": True,
                }
            )
            .execute()
            .data[0]
        )
        supabase.table("clinops_audit").insert(
            {
                "hospital_id": hid,
                "actor_id": member["id"],
                "action": "ORGANISATION_PROVISIONED",
            }
        ).execute()
    except Exception:
        if uid:
            supabase.auth.admin.delete_user(uid)
        # Keep provisioned records for diagnosis if audit has already been written.
        raise
    print("Organisation ID:", hid)
    print("Organisation code:", code)
    print("Administrator login:", args.login.lower())
    print(
        "Deliver credentials privately. The administrator must change the password on first sign-in."
    )


if __name__ == "__main__":
    main()
