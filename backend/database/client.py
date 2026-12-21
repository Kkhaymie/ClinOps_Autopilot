# backend/database/client.py
"""
Supabase client singleton.

Every other data-access module (`database.queries`, `intelligence.pattern_detector`,
etc.) imports `supabase` from here, so this file must expose a ready-to-use
client as soon as it is imported. Credentials come from the environment
(loaded via `.env` through python-dotenv in main.py, but we also call
load_dotenv() here so this module works if imported standalone, e.g. in tests).
"""

import os

from dotenv import load_dotenv
from supabase import create_client, Client

load_dotenv()

SUPABASE_URL = os.getenv("SUPABASE_URL")

# Backend requires a server-only service-role credential. Never use the public key.
SUPABASE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY")

if not SUPABASE_URL or not SUPABASE_KEY:
    raise RuntimeError(
        "Missing Supabase credentials. Set SUPABASE_URL and "
        "SUPABASE_SERVICE_ROLE_KEY in backend/.env"
    )

supabase: Client = create_client(SUPABASE_URL, SUPABASE_KEY)
