# Organisations, studies and research sites

ClinOps supports the structure **organisation → study → research site → participant**. A sponsor, CRO, academic research organisation, or site network can oversee studies running at multiple sites. A site is a place/team responsible for enrolment and clinical follow-up; it does not have to be a hospital.

## Set up your workspace

1. Organisation settings: choose the organisation type and review its name, entry code and fallback contact details.
2. Research sites: edit the migrated primary site, or add further sites with site references, locations and study-team contacts. A site reference labels a site; it is not a sign-in credential.
3. Studies: select the participating sites and record the protocol, intervention, and optional sponsor/CRO names. Existing studies remain connected to the primary site. Add further sites from the study card.
4. Team & access: admins oversee the whole organisation. Staff receive either organisation oversight access or an explicit list of assigned sites. Changes to staff scope require sign-in again. Site staff can enrol/reset only their own sites' participants.
5. Participants: enrol into an active study AND one of its connected research sites. Their organisation code, login name and temporary-password workflow remain the same. Participants see their site's contact details and their own reports.
6. Reporting channels: a connector may be shared across the organisation or bound to one site. A site-bound channel cannot submit a report against another site's participant. Unknown senders on shared channels require organisation oversight matching; unknown senders on site channels remain available to the responsible site team.
7. Notifications: verified/urgent case alerts go to opted-in organisation oversight staff and the responsible site's staff. A site-bound unidentified urgent report routes to that site's team plus oversight. Unidentified reports with no site route to oversight until matched.

## Access and data preservation

The organisation is the tenant boundary. Site staff can access only assigned-site cases, participant records, attachments, original messages, response history, analytics, deadlines and queues. Cross-site signal aggregation is reserved for organisation oversight. Patient records are not exposed merely because a staff member belongs to the same organisation.

The migration keeps existing organisation/account/study/participant/case IDs and codes. Every existing tenant gets a primary research site; current studies, participants and reports are assigned there. Existing admins retain oversight. Existing staff are assigned to their organisation's primary site. No reports, accounts, provider keys or private files are recreated.

The old physical `clinops_hospitals`, `hospital_id`, `clinops_trials` and `trial_id` identifiers remain compatibility storage keys. Public UI and canonical access routes use organisation/study terminology. `/hospital` and `/trials` bookmarks redirect to `/organisation` and `/studies`; old API/header/login aliases remain supported. Remembered organisation selection upgrades the old local storage entry without persisting a session.

The migration adds scoped RLS and server-only workflow checks. There are no browser writes to the site/assignment tables. Memberships and assignments in the database determine scope; editable user metadata does not grant access.

Sponsor/CRO names on a study are descriptive metadata. They do not share records with a separate organisation's tenant. Cross-organisation sponsor/CRO collaboration would require a separate, explicit sharing and delegation design.

## Deployment

Apply `supabase/migrations/20261013044514_organisation_study_sites.sql` after the multichannel migration. Deploy the matching API/frontend. Existing worker storage references remain compatible; use the latest main download for site-aware ingress and organisation bootstrap options. `start-worker.ps1 -SetupOrganisation` (or the legacy -SetupHospital alias) provisions a NEW organisation, so do not use it again to migrate an existing account.

The test suite migrates an existing tenant with accounts and a report, then exercises multi-site enrolment, scoped RLS, SQL workflow authorization, analytics, notification routing, foreign keys and oversight scope. Provider activation and laptop-worker availability still apply to the free testing arrangement.
