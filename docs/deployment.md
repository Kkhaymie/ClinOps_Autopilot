# Deployment

The frontend is hosted on Vercel at https://clin-ops-autopilot.vercel.app. The free API is https://clinops-hospital-api.onrender.com in the Sentara ClinOps Render workspace. The Docker worker runs on the operator's computer for free testing. No paid worker is provisioned.

Render currently tracks the `feature/hospital-platform` deployment branch; releases mirror validated code there. Vercel production tracks main. The host name is a compatibility URL; ClinOps now supports research organisations and multiple sites.

For a fresh Supabase project, apply `db/007_hospital_platform.sql`, `db/008_hospital_security_hardening.sql`, then the migrations in `supabase/migrations/` in order. The backend needs the private service-role key; the browser uses only the public Supabase key. Configure exact frontend origins, including X-Organisation-Id in the API CORS headers. The old X-Hospital-Id alias remains supported.

See [free testing](free-testing.md), [organisation setup and permissions](organisation-model.md), and [provider activation](multichannel-setup.md). For an existing deployment, apply only migrations that have not already been applied. Existing accounts, codes, reports and files are retained.

The local worker must stay running during demonstrations. Free Render cold starts and an offline laptop can delay processing and external replies; real clinical operations need responsive intake, a reliable worker and staffed escalation coverage.

Acceptance checks include organisation-code sign-in, remembered selection, temporary-password change, cross-organisation and cross-site access denial, study/site enrolment, media processing, preserved receipts/replies, staff alert opt-in, and provider round trips using test destinations.
