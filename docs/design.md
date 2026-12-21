# Design decisions and validation boundaries

## Core workflow

ClinOps Autopilot landing page (`/`) → organisation entry (`/organisation`) → organisation profile → sign-in (`/login`) → mandatory temporary-password change → role workspace. Only the organisation ID/code is saved in localStorage. Auth sessions are memory-only, so a page reload or return visit requires sign-in; idle/background locks also sign out. Organisation codes are selectors, not secrets granting patient access.

Participant receipt → atomic case/message/private attachments/audit/job → durable worker → original evidence plus AI suggestions → human review → follow-up, recorded submission, or closure. Follow-ups preserve all messages and reopen completed cases. Idempotency keys reject reuse with different content. Staff decisions use optimistic versions and valid transitions. Edited reply text is committed with the decision. Assessment output never overwrites human-reviewed severity. Intensity, seriousness criteria, expectedness, urgency and report category are separate fields.

External provider receipt → authenticated organisation ingress → durable raw queue → verified contact match or staff resolution → the same reporting pipeline. Failed matching/media/AI/delivery remains visible. Private files use owned uploads and short-lived authorized download links. Unmatched media metadata stays preserved; unsupported native types still need import by staff from the organisation provider account.

## Improvements addressing the earlier audit

- API and database controls isolate organisations and participants; no shared global analytics.
- No unauthenticated staff actions, public patient media, arbitrary media URL fetches or unprotected webhook route mounting.
- Raw reports save before asynchronous processing; separate durable workers replace disposable FastAPI background tasks and per-API schedulers.
- Queue leases, bounded retries, heartbeats and explicit failures support worker restarts and long media processing.
- Human edits and audit entries persist with receipt/decision transactions; audit history is append-only.
- AI output is schema-validated; invented confidence percentages, autonomous medical advice and guessed regulatory deadlines are removed.
- Case transitions, submission references, worsening follow-ups and exploratory human-reviewed signals are explicit.
- Deadline/response notifications are deduplicated; new follow-ups restart their response clock.

## Remaining work before clinical deployment

This release does not claim clinical validation, a regulatory reporting certification or a legal retention policy. The care team must validate triage, languages/transcriptions, expectedness against actual trial reference material, urgency routing and applicable reporting rules. Deadlines are entered with a rule version/reason, rather than guessed from symptom severity. “Submitted” means staff recorded an external submission reference; this app does not file with a regulator.

Signals are exploratory exact-normalized symptom clusters from three or more participants over 72 hours, not causal findings. They do not account for denominators, baseline rates, coding dictionaries or cross-language synonyms. A dismissed cluster remains suppressed until it contains new cases.

AI is optional: absent keys or unreadable media require manual review. The worker processes at most 120 seconds of video audio and eight frames; scanned PDFs, HEIC and unsupported files require manual review. The report still retains the original file. Deployments should add an approved malware scanner/quarantine workflow before accepting untrusted files at production scale; MIME/size checks alone do not prove file safety.

Organisation roster/import selectors and deadline/operations/signal lists currently have bounded limits (200 for participant roster and deadlines, 100 for operations/signals). Large organisation cohorts need server-side search/pagination on those screens. Cases already use pagination and globally ordered triage priority. Staff can download an audited JSON case record with assessment, messages, attachment metadata and history; original files remain protected and are downloaded separately. Legacy TMF/approvals/staff bookmarks redirect to the appropriate current workspace. No universal password recovery link or automated credential delivery is assumed: staff reset participant credentials and hand them over privately. The organisation operator handles administrator recovery.

The build and automated API/database tests run locally; live provider integration checks and interactive camera/microphone/mobile testing still require the actual deployment and suitable browser/device access. Existing legacy records require supervised organisation assignment/import; they are not silently migrated.

