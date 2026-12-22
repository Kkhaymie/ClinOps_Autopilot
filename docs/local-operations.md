# Local operations and recovery (synthetic demo)

Run from the repository root on the demo Windows machine:

```powershell
powershell -NoProfile -File .\scripts\check-local-ops.ps1
```

The check uses the local API (8101), frontend (3101) and isolated ClinOps Supabase database container. It is read-only and reports aggregate states only. No report bodies, participant identifiers, passwords, provider keys or raw exception text are included. It exits 2 when a service or queue requires attention. It does not prove a worker is healthy merely because a process exists; a recent successful fictional report and a clean queue are additional evidence. The 120-second pending threshold is a demo engineering threshold, not a clinical or regulatory deadline.

## If a check requires attention

- API/frontend unavailable: verify the local processes and exact local URLs. Do not switch to the existing hosted instance.
- Worker absent or pending jobs old: verify that the local database is reachable and start only the ClinOps worker with the explicit local API URL and its corresponding server key. Leave both AI approval lists empty unless a fictional organisation is explicitly authorised.
- Expired leases: inspect the existing Operations page; worker lease expiry/retry logic handles recovery. Do not delete jobs or reset attempts directly.
- Failed assessments: route the original report to the staffed manual-review process. Investigate configuration before resuming AI.
- Failed deliveries or uncertain provider acceptance: reconcile provider evidence before any resend; do not automatically retry an uncertain clinical message.
- Manual review count is informational, not a failed queue. A human must review the original report; it is not evidence of clinical accuracy.
- Audit activity is an aggregate count, not proof of completeness. Inspect the authorised case audit history for decision provenance.

Run the probe manually before and after a synthetic demonstration. A continuous hosted monitor, independent worker heartbeat, alert routing, restore drill and staffed escalation coverage remain prerequisites for real operational use. No paid service is needed for this local check. Never test with real participant data.