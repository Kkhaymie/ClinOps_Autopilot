# Connected reporting: operator setup

Apply `supabase/migrations/20261011202836_multichannel_reporting.sql` after `db/007_hospital_platform.sql` and `db/008_hospital_security_hardening.sql`. Run the current API and worker against the upgraded schema.

The Vercel frontend tracks main. The free Render API currently tracks `feature/hospital-platform`; keep that deployment branch at the released main commit until the Render service branch is changed to main. This release provisions no paid infrastructure.

## Update the laptop worker

Stop the old worker with Ctrl+C. Download the latest **main** ZIP, extract it and run `powershell -ExecutionPolicy Bypass -File .\start-worker.ps1` in the new folder. Do not run `-SetupOrganisation` again for the existing organisation. Docker reuses cached layers where possible.

Set organisation-specific channel variables in the same PowerShell session before launching. The script forwards variable names without printing their values. Render API credentials are not automatically available on the laptop. Use a local secret manager or hidden prompts; never put provider keys in chat or Git.

## Organisation workflow

1. Admin creates an active trial, then enrols participants. The assigned login name, uppercased, is the participant's reporting code; the organisation entry code is separate.
2. Record the participant's correct +country-code phone, email and/or private Telegram chat ID. A code is a routing hint, never authority to read medical history. Shared, changed and unknown contacts are retained in Operations for staff matching.
3. Add a connection in Integrations with its adapter and participant-facing address. Provision its secrets on the API and worker; enable after configuration. “Configured” means required values exist, not that delivery has been tested.
4. Staff opt in under Operations → Your external alerts. Telegram users must start the organisation bot. WhatsApp needs a recipient's opt-in and approved staff-alert template.
5. Admin records clinician-approved wording under Organisation settings → Trial guidance library, with trial and version. Staff select, review and send it from the case. Retiring a version removes it from future choices.

## Credential references

`PREFIX` means the organisation-specific environment reference shown in Integrations. Its value is a random webhook credential. Additional keys use the suffixes below. Never use NEXT_PUBLIC variables for these.

| Adapter | Channels | Additional environment suffixes |
| --- | --- | --- |
| meta | WhatsApp | `_APP_SECRET`, `_ACCESS_TOKEN`; account identifier = Meta phone number ID. `_ALERT_TEMPLATE`, optional `_TEMPLATE_LANGUAGE` for staff alerts |
| telegram | Telegram | `_BOT_TOKEN` |
| africastalking | SMS, USSD | SMS: `_API_KEY`, `_USERNAME` (`sandbox` for simulator); USSD: callback credential only |
| smtp | Email gateway intake + SMTP replies | `_SMTP_HOST`, `_SMTP_PORT` (587 default), `_SMTP_USER`, `_SMTP_PASSWORD`, `_SMTP_FROM` |
| gateway | Existing email, SMS, voice or social automation | `_DELIVERY_URL`; add its exact HTTPS hostname to `CLINOPS_GATEWAY_HOSTS` |

Set worker `CLINOPS_MEDIA_HOSTS=lookaside.fbsbx.com,api.telegram.org` for Telegram/Meta media (Windows launcher supplies this). Meta uses `META_GRAPH_VERSION` (default v23.0; select an app-supported version).

## Receiving endpoints

All paths start with `/api/v2/inbound/{integration_id}`. Configure retries for non-2xx responses. Successful receipt means the original event was saved.

- **WhatsApp:** base endpoint, GET verification and Meta-signed POST. Set account identifier to the expected phone number ID. Text and media references are retained.
- **Telegram:** `/telegram`. Register Bot API `setWebhook` with `secret_token=PREFIX_VALUE`. The server checks X-Telegram-Bot-Api-Secret-Token. Only private chats are accepted, including voice/audio/video/photos/documents. Provider media limits apply; retrieval failures remain in Operations.
- **Africa's Talking SMS:** `/sms?token=PREFIX_VALUE`. Configure a two-way number/shortcode as participant-facing address. Fields: `id`, `from`, `to`, `text`; `to` must match that address. An alphanumeric outbound sender ID alone cannot receive reports. Example participant message: `P001 I have felt unwell since this morning`.
- **Africa's Talking USSD:** `/ussd?token=PREFIX_VALUE`. Fields: `sessionId`, `phoneNumber`, `serviceCode`, `text`; assigned serviceCode must match the participant-facing address. Menu: participant code → reason → symptom → urgency → confirmation. Cancelled sessions do not create reports. No AI runs inside a USSD session.
- **Email / voice gateway:** base endpoint, Authorization: Bearer PREFIX_VALUE, JSON `{source_id, sender, body, media}`. Source IDs must be stable across retries. Preserve the original participant sender; filter auto-replies and email bounces. Upload voice recordings through the private gateway upload endpoint, then reference attachment_id. Arbitrary remote file URLs are rejected.

Provision callback tokens privately. App access logging is disabled to avoid query credentials in application logs. Restrict/redact provider/proxy request logs, or use a gateway to move the credential into X-ClinOps-Token. Verify supported networks and procurement with the provider. The free Africa's Talking sandbox uses a simulator, not live handsets.

## Receipts, replies and clinical review

Portal receipts are saved with the original report transaction. External receipts are queued with the original incoming event, before matching or AI. USSD acknowledges in-session. A separate delivery lane prevents slow AI from blocking receipts; the laptop worker must still be running. Render Free cold starts can exceed USSD/provider timeouts, so the free setup is for testing.

AI offers assessment suggestions and a response draft, never autonomous medical advice or medication changes. Expected effects still require assessment. Clinician-approved trial guidance is selected by a staff reviewer.

“Approve & send reply” saves the exact reply in the portal and queues it to the latest reporting channel. USSD/voice produce a phone-follow-up task. SMS replies can span multiple billable message segments. WhatsApp free-form replies require a 24-hour user-initiated window; expired windows are surfaced for staff follow-up.

Staff notifications go only to explicit subscriptions for reviewed AE/SAE cases or urgent reports awaiting verification. Routine unverified events stay in the workspace. The WhatsApp staff template must have one body parameter for the case reference (or `Operations`). Suggested approved wording: “A ClinOps safety update needs your review. Reference: {{1}}. Open your secure organisation workspace.” Store its approved name in `_ALERT_TEMPLATE`.

Response history records originals, automatic receipts, staff replies, attempts and provider receipts. `accepted` means provider acceptance, not handset delivery or reading. Native-provider timeouts/crashes can leave acceptance uncertain; the worker pauses these deliveries for operator reconciliation before retry. Gateways should honour Idempotency-Key. Before a sender is linked, source and receipt remain in Operations/storage.

## Acceptance checks

Use synthetic participants and destinations: full trial name without refocusing; trial and participant creation; portal report and receipt; duplicate SMS callback; invalid credential; shared phone matching; USSD cancel/confirm; media failure retained; reply on original channel; subscription opt-out; routine versus urgent/verified alert; outage/retry; saved reply and acceptance history. A channel is live only after a real provider round trip.

Provider account activation, number provisioning, fees, clinical approval, response hours and staffing require organisation/operator setup.
