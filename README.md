# ClinOps Autopilot — organisation reporting platform

An organisation-scoped clinical trial reporting workspace. Participants sign in with care-team-issued accounts and send text, voice recordings, video, images, audio, PDFs, or text files. Staff review the original report, edit assessments and replies, manage follow-ups and record reporting deadlines. Administrators manage organisation details, staff, trials and channel integrations.

The organisation entry code selects the organisation. It is not authentication. That selection is remembered on the device. Sessions use tab-scoped sessionStorage to survive reloads, and the portal signs out after 15 minutes of inactivity. The activity deadline survives reloads and is checked when returning to a background tab; token refresh does not reset it. Accounts require a password change at first use.

## Run locally

1. Apply `db/007_hospital_platform.sql`, `db/008_hospital_security_hardening.sql`, and subsequent `supabase/migrations/` files to a **ClinOps Supabase project**, with Auth and Storage enabled. This standalone additive migration does not require the old migrations and does not move or delete legacy records.
2. Copy `backend/env.example` to `backend/.env` and configure server-only Supabase credentials and explicit frontend origins. Optional AI keys enable analysis; without them reports still save and require manual review.
3. Install Python 3.12, the backend requirements, and `ffmpeg`. From `backend`, run `python main.py` and, in a separate process, `python -m portal.worker`. The worker processes durable ingress, analysis and delivery queues and deadline monitoring.
4. From `backend`, provision each organisation: `python -m portal.bootstrap --organisation "Organisation name" --city "Lagos" --admin-name "Administrator name" --login organisation.admin`. Enter a temporary password when prompted. Give the resulting code, login and password to that administrator privately.
5. Copy `frontend/env.example` to `frontend/.env.local`. Set the public Supabase URL/anon key and API URL. From `frontend`, run `npm ci` then `npm run dev`. Never put the service-role key in this file.
6. Sign in as administrator, change the password, set emergency contact information, create trials and enrol staff/participants. The account creation screen shows assigned credentials once for private handoff.

## Verification

`npm ci && npm run test:db` applies the full migration to an embedded Postgres engine and exercises tenancy, RLS, atomic receipts, retries, case transitions, human review and lease handling. `python -m pytest tests/test_portal.py -q` tests API failure behaviour and authorization. `cd frontend && npm ci && npm run build` verifies the production frontend. GitHub Actions runs these checks without production secrets.

See [deployment](docs/deployment.md), [integrations](docs/integrations.md) and [design and remaining validation](docs/design.md).

## Multichannel reporting upgrade

See the [step-by-step channel walkthrough](docs/channel-walkthrough.md) and [channel setup and acceptance](docs/multichannel-setup.md). Apply the additional migrations in `supabase/migrations/` after the numbered `db/` migrations. `npm run test:frontend` verifies modal focus and route boundaries.

See [organisation, study and site setup](docs/organisation-model.md) for scope assignments and preserved legacy identifiers.


## AI provider setup

Text analysis supports Groq and Mistral. For Groq, set `GROQ_API_KEY` and `CLINOPS_AI_PROVIDER=groq` in the worker environment. The default Groq model is `openai/gpt-oss-20b`; override it with `CLINOPS_GROQ_MODEL`. Audio transcription also uses `GROQ_API_KEY`. Image and video-frame reading still require Mistral vision access; this change does not replace that integration.

`CLINOPS_AI_PROVIDER=auto` prefers Groq if its key is configured, otherwise Mistral. Explicit selection does not fall back to another provider when a request fails. Missing keys preserve reports for manual review; provider errors use the existing durable retry queue. AI suggestions and reply drafts still require human review. Test with fictional reports before using a provider for participant data.

On Windows, download current main, keep your credentials in the same PowerShell session, run `powershell -ExecutionPolicy Bypass -File .\start-worker.ps1 -AiProvider groq`. The launcher privately prompts for a Groq key if it is not already set. Restarting recreates the container with the selected settings. Run `docker exec CONTAINER_ID python -m portal.check_ai` from another terminal for a synthetic analysis test. It prints no keys or report contents. Retry failed analysis jobs in Operations after the test passes.

See [account recovery and platform-owner access](docs/access-recovery.md) for owner activation and recovery email setup.
