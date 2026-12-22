# ClinOps Autopilot ? accelerator demonstration

## Product positioning

ClinOps Autopilot is a clinical research operations and participant-reporting platform. It helps study teams receive participant reports, organise cases across research sites, prepare AI-assisted assessment suggestions, route human review and preserve decisions and audit evidence. It is not an autonomous clinician, diagnostic service, or regulatory reporting authority.

**Problem:** fragmented participant communications and manual handoffs can make study teams spend time reconstructing reports and review history. ClinOps aims to make intake, review and follow-up traceable in one workflow. Quantified time savings, adoption and clinical outcomes have not yet been measured in a live study.

**Builder context:** Ekemini Ebong brings over a decade of pharmacy practice and data/AI automation experience. The product also incorporates the merged PapyT contribution; do not represent collaborative work as exclusively authored.

## Architecture

Participant portal ? versioned FastAPI interface ? isolated Supabase/PostgreSQL queue and case history ? background assessment worker ? authorised clinician/reviewer portal ? reviewed decision and participant reply ? audit trail.

Organisation and site membership govern access. AI produces a structured suggestion only. External AI requires explicit organisation approval; attachment analysis also requires separate approval. Unavailable or rejected AI output routes to manual assessment. The human decision remains authoritative. Channel adapters exist, but their live provider round trips are outside this evidence.

## Five-minute demonstrator (fictional data only)

1. Sign in to the fictional participant organisation. Explain temporary-password enforcement and participant isolation.
2. Open the previously closed synthetic case. Walk through its original report, acknowledgement, approved clinician reply, follow-up and final closed state. Do not expose passwords, participant identifiers, secret keys or private URLs.
3. As an authorised staff reviewer, show the case timeline, suggested assessment and audit history. Explain how the reviewer, not the AI, approves decisions and communications.
4. Explain the separate successful fictional Groq queue run. Its job completed in one attempt and its case reached ASSESSED; no AI reply was automatically sent. On the accelerator branch, external AI is denied by default until an approved organisation is explicitly allowlisted. Do not enable a hosted provider just for a demo.
5. Run `scripts/check-local-ops.ps1` and show aggregate queue state. Explain that a manual-review case is expected, not a queue failure.

## Evidence checkpoint (22 December 2026)

| Evidence | Result | Boundary |
|---|---|---|
| Backend test suite | 65 passed | Mocked/unit API contracts, not clinical validity |
| Synthetic API acceptance | 9/9 | Local isolated database |
| Direct AI fixtures | 5/5 structurally handled | Four model outputs plus one explicit manual fallback; not a clinical benchmark |
| Controlled AI queue | One job completed, one attempt, ASSESSED | Re-verified on the refreshed candidate with only the new fictional organisation allowlisted; unrelated organisation denied |
| Closed case journey | Closed in participant and reviewer views | Synthetic case only |
| Local operational probe | API, frontend, DB responsive; worker process detected; four done jobs; no expired leases or failures | Point-in-time, not a hosted SLA |
| Audit activity | 34 events in the preceding 24h at the probe | Aggregate count, not a completeness audit |
| Frontend/DB checks | Three frontend suites, frontend lint/build, DB workflow tests passed at earlier checkpoint | Rerun against release candidate |

The candidate at commit 65aca29 was refreshed locally. Live validation privacy and the controlled AI queue passed; the normal worker was restored without provider keys and without AI permission. GitHub Actions run 50991293732 passed the full verification workflow. The initial operational snapshot above remains historical evidence. No real participant data, real clinical deployment, measured clinical performance, customer traction, or regulatory compliance is claimed.

## Accelerator narrative

- **Target users:** study coordinators, investigators, clinical operations teams and participants.
- **Potential value:** reduce manual routing, make outstanding reviews visible, support a structured record and preserve clinician oversight.
- **Validation plan:** supervised synthetic simulation; independent reviewer evaluation of AI suggestion quality; measured intake-to-review turnaround, reviewer effort, escalation coverage and failure recovery; then approved pilot only with appropriate data-governance controls.
- **Sustainability:** evaluate organisation/site subscription or workflow-based pricing through customer discovery; no revenue or signed pilot is implied.
- **Deployment:** retain the current collaborator-controlled hosted instance unchanged; use a separate local synthetic environment until final release gates are met.

## Release gates

- Candidate CI, database workflow, frontend build and controlled end-to-end smoke checks: passed for 65aca29.
- Organisational text AI permission verified in the running candidate; attachment approval covered by regression tests, live attachment processing remains unverified.
- Independent privacy/security review, dependency review, restore exercise, monitoring and escalation coverage.
- Confirm provider data-processing terms, appropriate agreements and applicable clinical/data governance before processing real participant information.
- Confirm accelerator-specific eligibility and submission requirements against its official rules before submission.
- Obtain explicit release approval before changing the public deployment.

For local support see [operations and recovery](local-operations.md).
