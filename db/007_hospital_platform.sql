-- Standalone, additive v2 schema. Legacy records are intentionally not reassigned.
begin;
create extension if not exists pgcrypto;
create schema if not exists clinops_private;
revoke all on schema clinops_private from public;

create table if not exists public.clinops_hospitals (
 id uuid primary key default gen_random_uuid(), name text not null,
 entry_code text not null unique check(entry_code ~ '^[A-Z0-9-]{4,24}$'),
 city text not null default '', support_phone text not null default '',
 support_email text not null default '', emergency_message text not null default 'If you feel this is an emergency, seek immediate medical care. Do not wait for a reply here.',
 active boolean not null default true, created_at timestamptz not null default now()
);
create table if not exists public.clinops_memberships (
 id uuid primary key default gen_random_uuid(), hospital_id uuid not null references clinops_hospitals,
 user_id uuid not null references auth.users on delete cascade,
 role text not null check(role in ('admin','staff','participant')), full_name text not null,
 login_name text not null, active boolean not null default true, contact_email text, contact_phone text,
 session_valid_after timestamptz,
 must_change_password boolean not null default true,
 created_at timestamptz not null default now(), unique(hospital_id,user_id), unique(hospital_id,login_name)
);
create table if not exists public.clinops_trials (
 id uuid primary key default gen_random_uuid(), hospital_id uuid not null references clinops_hospitals,
 name text not null, drug_name text not null default '', protocol_reference text not null default '',
 active boolean not null default true, created_at timestamptz not null default now(), unique(hospital_id,id)
);
create table if not exists public.clinops_participants (
 id uuid primary key default gen_random_uuid(), hospital_id uuid not null references clinops_hospitals,
 membership_id uuid not null unique references clinops_memberships on delete cascade,
 trial_id uuid not null, participant_code text not null, language text not null default 'English',
 email text, phone text, telegram_id text, created_at timestamptz not null default now(),
 foreign key(hospital_id,trial_id) references clinops_trials(hospital_id,id),
 unique(hospital_id,participant_code), unique(hospital_id,id)
);
create table if not exists public.clinops_cases (
 id uuid primary key default gen_random_uuid(), hospital_id uuid not null references clinops_hospitals,
 participant_id uuid not null, trial_id uuid not null,
 state text not null default 'NEW' check(state in ('NEW','IN_REVIEW','FOLLOW_UP','APPROVED','REJECTED','SUBMITTED','CLOSED')),
 assessment_state text not null default 'QUEUED' check(assessment_state in ('QUEUED','ASSESSED','MANUAL_REQUIRED','FAILED')),
 severity text not null default 'Unassessed' check(severity in ('Unassessed','Mild','Moderate','Severe','Life-threatening')),
 urgency text not null default 'Unassessed', category text not null default 'Unassessed',
 seriousness_criteria jsonb not null default '[]', expectedness text not null default 'Unknown',
 symptoms jsonb not null default '[]', ai_assessment jsonb, reviewed_assessment jsonb,
 priority_rank integer generated always as (case when severity='Life-threatening' or urgency='Emergency' or (state in ('NEW','IN_REVIEW','FOLLOW_UP') and (ai_assessment->>'severity'='Life-threatening' or ai_assessment->>'urgency'='Emergency')) then 0 when severity='Severe' or urgency='Urgent' or (state in ('NEW','IN_REVIEW','FOLLOW_UP') and (ai_assessment->>'severity'='Severe' or ai_assessment->>'urgency'='Urgent')) then 1 when severity='Unassessed' then 2 else 3 end) stored,
 response_started_at timestamptz not null default now(),
 assigned_to uuid references clinops_memberships, first_received_at timestamptz not null default now(),
 regulatory_deadline timestamptz, deadline_reason text, deadline_rule_version text,
 submission_reference text, submission_receipt_path text,
 version integer not null default 1, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 foreign key(hospital_id,participant_id) references clinops_participants(hospital_id,id),
 foreign key(hospital_id,trial_id) references clinops_trials(hospital_id,id), unique(hospital_id,id)
);
create table if not exists public.clinops_messages (
 id uuid primary key default gen_random_uuid(), hospital_id uuid not null references clinops_hospitals,
 case_id uuid not null, sender_membership_id uuid references clinops_memberships,
 direction text not null check(direction in ('inbound','outbound')), channel text not null default 'portal',
 body text not null default '', transcript text, source_id text, idempotency_key text not null,
 request_fingerprint text not null, created_at timestamptz not null default now(),
 foreign key(hospital_id,case_id) references clinops_cases(hospital_id,id),
 unique(hospital_id,idempotency_key), unique(hospital_id,id)
);
create table if not exists public.clinops_attachments (
 id uuid primary key default gen_random_uuid(), hospital_id uuid not null references clinops_hospitals,
 uploaded_by uuid references clinops_memberships, integration_id uuid, storage_path text not null unique,
 filename text not null, content_type text not null, size_bytes bigint not null check(size_bytes between 1 and 52428800),
 message_id uuid references clinops_messages, verified boolean not null default false,
 created_at timestamptz not null default now()
);
create table if not exists public.clinops_jobs (
 id uuid primary key default gen_random_uuid(), hospital_id uuid not null references clinops_hospitals,
 case_id uuid not null references clinops_cases, message_id uuid not null references clinops_messages,
 state text not null default 'pending' check(state in ('pending','running','done','failed')),
 attempts integer not null default 0, available_at timestamptz not null default now(),
 lease_until timestamptz, lease_token uuid, last_error text, created_at timestamptz not null default now(), unique(message_id)
);
create table if not exists public.clinops_outbox (
 id uuid primary key default gen_random_uuid(), hospital_id uuid not null references clinops_hospitals,
 case_id uuid references clinops_cases, integration_id uuid,
 channel text not null, destination text not null, body text not null,
 dedupe_key text not null unique, state text not null default 'pending' check(state in ('pending','running','done','failed')),
 attempts integer not null default 0, available_at timestamptz not null default now(), lease_until timestamptz,
 lease_token uuid, last_error text, provider_receipt text, created_at timestamptz not null default now()
);
create table if not exists public.clinops_audit (
 id bigint generated always as identity primary key, hospital_id uuid not null references clinops_hospitals,
 actor_id uuid references clinops_memberships, case_id uuid references clinops_cases,
 action text not null, details jsonb not null default '{}', created_at timestamptz not null default now()
);
create table if not exists public.clinops_signals (
 id uuid primary key default gen_random_uuid(), hospital_id uuid not null references clinops_hospitals,
 trial_id uuid not null references clinops_trials, symptom text not null,
 participant_ids jsonb not null, case_ids jsonb not null, state text not null default 'OPEN' check(state in ('OPEN','INVESTIGATING','DISMISSED','CLOSED')),
 notes text, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index if not exists clinops_open_signal on clinops_signals(hospital_id,trial_id,symptom) where state in ('OPEN','INVESTIGATING');
create table if not exists public.clinops_integrations (
 id uuid primary key default gen_random_uuid(), hospital_id uuid not null references clinops_hospitals,
 provider text not null check(provider in ('email','whatsapp','sms','telegram','voice')),
 label text not null, secret_env text not null check(secret_env ~ '^[A-Z][A-Z0-9_]{2,80}$'),
 enabled boolean not null default false, account_identifier text not null default '',
 created_at timestamptz not null default now()
);
alter table clinops_outbox drop constraint if exists clinops_outbox_integration_id_fkey;
alter table clinops_outbox add constraint clinops_outbox_integration_id_fkey foreign key(integration_id) references clinops_integrations;
create table if not exists public.clinops_unmatched (
 id uuid primary key default gen_random_uuid(), hospital_id uuid not null references clinops_hospitals,
 integration_id uuid not null references clinops_integrations, source_id text not null,
 sender text not null, body text not null, media jsonb not null default '[]', participant_id uuid references clinops_participants,
 resolved boolean not null default false, state text not null default 'pending' check(state in ('pending','running','done','failed')),
 attempts integer not null default 0, available_at timestamptz not null default now(),lease_until timestamptz,lease_token uuid,last_error text,
 created_at timestamptz not null default now(), unique(integration_id,source_id)
);
create table if not exists public.clinops_rate_limits(key text primary key, window_start timestamptz not null, hits integer not null);
create table if not exists public.clinops_notifications (
 id uuid primary key default gen_random_uuid(),hospital_id uuid not null references clinops_hospitals,
 case_id uuid references clinops_cases,title text not null,body text not null,dedupe_key text not null unique,
 created_at timestamptz not null default now()
);
alter table clinops_messages add column if not exists assessment jsonb;
create index if not exists clinops_case_queue on clinops_cases(hospital_id,state,priority_rank,first_received_at);
create index if not exists clinops_case_patient on clinops_cases(hospital_id,participant_id,created_at desc);
create index if not exists clinops_message_case on clinops_messages(case_id,created_at);
create index if not exists clinops_job_claim on clinops_jobs(state,available_at);
create index if not exists clinops_outbox_claim on clinops_outbox(state,available_at);

-- RLS uses a private helper. Memberships never query themselves through RLS.
create or replace function clinops_private.member_role(h uuid) returns text
language sql stable security definer set search_path = '' as $$
 select role from public.clinops_memberships where hospital_id=h and user_id=auth.uid() and active limit 1;
$$;
create or replace function clinops_private.owns_case(c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
 select exists(select 1 from public.clinops_cases ca join public.clinops_participants p on p.id=ca.participant_id
 join public.clinops_memberships m on m.id=p.membership_id where ca.id=c and m.user_id=auth.uid() and m.active);
$$;
grant usage on schema clinops_private to authenticated;
revoke all on function clinops_private.member_role(uuid), clinops_private.owns_case(uuid) from public;
grant execute on function clinops_private.member_role(uuid), clinops_private.owns_case(uuid) to authenticated;
do $$ declare t text; begin
 foreach t in array array['clinops_hospitals','clinops_memberships','clinops_trials','clinops_participants','clinops_cases','clinops_messages','clinops_attachments','clinops_jobs','clinops_outbox','clinops_audit','clinops_signals','clinops_integrations','clinops_unmatched','clinops_rate_limits','clinops_notifications'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from anon, authenticated',t);
 end loop;
end $$;
grant select on clinops_memberships to authenticated;
grant select(id,hospital_id,participant_id,state,created_at,updated_at,version) on clinops_cases to authenticated;
grant select(id,hospital_id,case_id,direction,body,created_at) on clinops_messages to authenticated;
create policy clinops_member_self on clinops_memberships for select to authenticated using(user_id=auth.uid() and active);
create policy clinops_case_read on clinops_cases for select to authenticated using(clinops_private.member_role(hospital_id) in ('admin','staff') or clinops_private.owns_case(id));
create policy clinops_message_read on clinops_messages for select to authenticated using(clinops_private.member_role(hospital_id) in ('admin','staff') or clinops_private.owns_case(case_id));
-- No direct client writes. All writes are checked by the API and transactional RPCs.
do $$ declare t text; begin for t in select tablename from pg_tables where schemaname='public' and tablename like 'clinops_%' loop execute format('grant all on public.%I to service_role',t); end loop; end $$;
grant usage,select on sequence clinops_audit_id_seq to service_role;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('clinops-private','clinops-private',false,52428800,array['image/jpeg','image/png','image/webp','image/heic','audio/webm','audio/ogg','audio/mpeg','audio/mp4','audio/wav','audio/x-wav','video/mp4','video/webm','video/quicktime','application/pdf','text/plain'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

-- Store message, case, job and audit in one transaction; retries cannot create duplicates.
create or replace function public.clinops_submit(h uuid, p uuid, actor uuid, c uuid, text_body text, ch text, idem text, fingerprint text, attachment_ids uuid[] default '{}')
returns jsonb language plpgsql security invoker set search_path=public as $$
declare existing clinops_messages; ca clinops_cases; msg clinops_messages; participant clinops_participants; n integer;
begin
 perform pg_advisory_xact_lock(hashtextextended(h::text||idem,0));
 select * into existing from clinops_messages where hospital_id=h and idempotency_key=idem;
 if found then
  if existing.request_fingerprint<>fingerprint then raise exception 'Idempotency key reused with different content'; end if;
  return jsonb_build_object('case_id',existing.case_id,'message_id',existing.id,'duplicate',true);
 end if;
 select * into strict participant from clinops_participants where id=p and hospital_id=h;
 if c is null then
  insert into clinops_cases(hospital_id,participant_id,trial_id) values(h,p,participant.trial_id) returning * into ca;
 else
  select * into strict ca from clinops_cases where id=c and hospital_id=h and participant_id=p for update;
  -- A new follow-up is preserved and reopens a completed case for review.
  update clinops_cases set state=case when state in ('CLOSED','REJECTED','SUBMITTED','APPROVED') then 'FOLLOW_UP' else state end,
   assessment_state='QUEUED',response_started_at=now(),version=version+1,updated_at=now() where id=c returning * into ca;
 end if;
 if actor is not null and not exists(select 1 from clinops_memberships where id=actor and hospital_id=h and active) then raise exception 'Invalid membership'; end if;
 insert into clinops_messages(hospital_id,case_id,sender_membership_id,direction,channel,body,idempotency_key,request_fingerprint)
 values(h,ca.id,actor,'inbound',ch,text_body,idem,fingerprint) returning * into msg;
 update clinops_attachments set message_id=msg.id where id=any(attachment_ids) and hospital_id=h and uploaded_by is not distinct from actor and verified and message_id is null;
 get diagnostics n=row_count;
 if n<>cardinality(attachment_ids) then raise exception 'Attachment is unavailable'; end if;
 insert into clinops_jobs(hospital_id,case_id,message_id) values(h,ca.id,msg.id);
 insert into clinops_audit(hospital_id,actor_id,case_id,action,details) values(h,actor,ca.id,'REPORT_RECEIVED',jsonb_build_object('message_id',msg.id,'channel',ch));
 return jsonb_build_object('case_id',ca.id,'message_id',msg.id,'duplicate',false);
end $$;

create or replace function public.clinops_transition(h uuid,c uuid,actor uuid,expected_version integer,new_state text,changes jsonb,reply text default '')
returns jsonb language plpgsql security invoker set search_path=public as $$
declare ca clinops_cases; prev text; member clinops_memberships;
begin
 select * into strict member from clinops_memberships where id=actor and hospital_id=h and active and role in ('admin','staff');
 select * into strict ca from clinops_cases where id=c and hospital_id=h for update;
 if ca.version<>expected_version then raise exception 'CASE_CONFLICT'; end if;
 prev=ca.state;
 if not ((prev='NEW' and new_state in ('IN_REVIEW','REJECTED')) or
 (prev='IN_REVIEW' and new_state in ('FOLLOW_UP','APPROVED','REJECTED')) or
 (prev='FOLLOW_UP' and new_state in ('IN_REVIEW','APPROVED','REJECTED')) or
 (prev='APPROVED' and new_state in ('SUBMITTED','CLOSED','FOLLOW_UP')) or
 (prev='SUBMITTED' and new_state in ('CLOSED','FOLLOW_UP')) or
 (prev='REJECTED' and new_state='IN_REVIEW') or
 (prev='CLOSED' and new_state='FOLLOW_UP')) then raise exception 'INVALID_TRANSITION'; end if;
 if new_state in ('APPROVED','REJECTED','CLOSED') and coalesce(changes->>'notes','')='' then raise exception 'Review notes required'; end if;
 if new_state='APPROVED' and coalesce(changes->>'severity',ca.severity)='Unassessed' then raise exception 'Human assessment required'; end if;
 if new_state='SUBMITTED' and coalesce(changes->>'submission_reference','')='' then raise exception 'Submission reference required'; end if;
 if changes ? 'assigned_to' and changes->>'assigned_to' is not null and not exists(select 1 from clinops_memberships where id=(changes->>'assigned_to')::uuid and hospital_id=h and role in ('admin','staff') and active) then raise exception 'Invalid assignee'; end if;
 update clinops_cases set state=new_state,version=version+1,updated_at=now(),
 severity=coalesce(changes->>'severity',severity),category=coalesce(changes->>'category',category),
 urgency=coalesce(changes->>'urgency',urgency),symptoms=coalesce(changes->'symptoms',symptoms),
 seriousness_criteria=coalesce(changes->'seriousness_criteria',seriousness_criteria),expectedness=coalesce(changes->>'expectedness',expectedness),
 assigned_to=case when changes ? 'assigned_to' then (changes->>'assigned_to')::uuid else coalesce(assigned_to,actor) end,
 regulatory_deadline=case when changes ? 'regulatory_deadline' then (changes->>'regulatory_deadline')::timestamptz else regulatory_deadline end,
 deadline_reason=coalesce(changes->>'deadline_reason',deadline_reason),deadline_rule_version=coalesce(changes->>'deadline_rule_version',deadline_rule_version),
 submission_reference=coalesce(changes->>'submission_reference',submission_reference),
 reviewed_assessment=case when new_state='APPROVED' then changes else reviewed_assessment end
 where id=c returning * into ca;
 if reply<>'' then
  insert into clinops_messages(hospital_id,case_id,sender_membership_id,direction,channel,body,idempotency_key,request_fingerprint)
  values(h,c,actor,'outbound','portal',reply,'decision:'||c||':'||ca.version,encode(digest(reply,'sha256'),'hex'));
 end if;
 insert into clinops_audit(hospital_id,actor_id,case_id,action,details)
 values(h,actor,c,'CASE_'||new_state,jsonb_build_object('from',prev,'version',ca.version,'changes',changes));
 return to_jsonb(ca);
end $$;

create or replace function public.clinops_claim(queue_name text) returns jsonb
language plpgsql security invoker set search_path=public as $$
declare result jsonb;
begin
 if queue_name not in ('clinops_jobs','clinops_outbox','clinops_unmatched') then raise exception 'Invalid queue'; end if;
 execute format('with next as (select id from %I where attempts<5 and ((state=''pending'' and available_at<=now()) or (state=''running'' and lease_until<now())) order by available_at for update skip locked limit 1) update %I q set state=''running'',attempts=attempts+1,lease_until=now()+interval ''10 minutes'',lease_token=gen_random_uuid() from next where q.id=next.id returning to_jsonb(q.*)',queue_name,queue_name) into result;
 return result;
end $$;

create or replace function public.clinops_rate_limit(k text,max_hits integer,seconds integer) returns boolean
language plpgsql security invoker set search_path=public as $$
declare n integer;
begin
 insert into clinops_rate_limits(key,window_start,hits) values(k,now(),1)
 on conflict(key) do update set hits=case when clinops_rate_limits.window_start<now()-make_interval(secs=>seconds) then 1 else clinops_rate_limits.hits+1 end,
 window_start=case when clinops_rate_limits.window_start<now()-make_interval(secs=>seconds) then now() else clinops_rate_limits.window_start end returning hits into n;
 return n<=max_hits;
end $$;
revoke all on function clinops_submit(uuid,uuid,uuid,uuid,text,text,text,text,uuid[]),clinops_transition(uuid,uuid,uuid,integer,text,jsonb,text),clinops_claim(text),clinops_rate_limit(text,integer,integer) from public,anon,authenticated;
grant execute on function clinops_submit(uuid,uuid,uuid,uuid,text,text,text,text,uuid[]),clinops_transition(uuid,uuid,uuid,integer,text,jsonb,text),clinops_claim(text),clinops_rate_limit(text,integer,integer) to service_role;

create or replace function public.clinops_alert(h uuid,c uuid,title_text text,body_text text,key_text text) returns void
language plpgsql security invoker set search_path=public as $$
declare notification_id uuid;
begin
 insert into clinops_notifications(hospital_id,case_id,title,body,dedupe_key) values(h,c,title_text,body_text,key_text)
 on conflict(dedupe_key) do nothing returning id into notification_id;
 if notification_id is null then return; end if;
 insert into clinops_outbox(hospital_id,case_id,integration_id,channel,destination,body,dedupe_key)
 select h,c,i.id,i.provider,
 case when i.provider='email' then m.contact_email else m.contact_phone end,
 title_text||E'\n'||body_text,key_text||':'||m.id||':'||i.id
 from clinops_integrations i join clinops_memberships m on m.hospital_id=i.hospital_id
 where i.hospital_id=h and i.enabled and i.provider in ('email','sms','whatsapp') and m.active and m.role in ('admin','staff')
 and case when i.provider='email' then coalesce(m.contact_email,'')<>'' else coalesce(m.contact_phone,'')<>'' end
 on conflict(dedupe_key) do nothing;
end $$;

create or replace function public.clinops_complete_assessment(job_id uuid,token uuid,assessment jsonb,transcription text)
returns void language plpgsql security invoker set search_path=public as $$
declare j clinops_jobs; ca clinops_cases; newer boolean; sev text; manual boolean;
begin
 select * into j from clinops_jobs where id=job_id and lease_token=token and state='running' for update;
 if not found then raise exception 'Lease no longer owned'; end if;
 select * into strict ca from clinops_cases where id=j.case_id for update;
 update clinops_messages set transcript=transcription,assessment=clinops_complete_assessment.assessment where id=j.message_id;
 select exists(select 1 from clinops_messages m join clinops_messages current on current.id=j.message_id
 where m.case_id=j.case_id and m.direction='inbound' and m.created_at>current.created_at) into newer;
 manual=coalesce(assessment->>'severity','Unassessed')='Unassessed';
 sev=assessment->>'severity';
 if not newer then
  update clinops_cases set ai_assessment=assessment,assessment_state=case when manual then 'MANUAL_REQUIRED' else 'ASSESSED' end,
   severity=case when ca.state in ('NEW','FOLLOW_UP') and ca.reviewed_assessment is null then sev else ca.severity end,
   urgency=case when ca.state='NEW' then assessment->>'urgency' else urgency end,
   category=case when ca.state='NEW' then assessment->>'category' else category end,
   symptoms=case when ca.state='NEW' then assessment->'symptoms' else symptoms end,
   version=version+1,updated_at=now() where id=j.case_id;
 end if;
 insert into clinops_audit(hospital_id,case_id,action,details) values(j.hospital_id,j.case_id,'AI_ASSESSMENT',jsonb_build_object('message_id',j.message_id,'manual_required',manual));
 if sev in ('Severe','Life-threatening') or assessment->>'urgency' in ('Urgent','Emergency') or assessment->'seriousness_criteria'<>'[]'::jsonb or manual or assessment->>'emotional_distress'='true' then
  perform clinops_alert(j.hospital_id,j.case_id,case when manual then 'Report needs manual assessment' else 'Priority report needs review' end,
   'Open the hospital workspace to review case '||left(j.case_id::text,8)||'.','assessment:'||j.message_id);
 end if;
 update clinops_jobs set state='done',lease_until=null,lease_token=null where id=job_id;
end $$;

create or replace function public.clinops_monitor() returns void
language plpgsql security invoker set search_path=public as $$
declare ca clinops_cases; threshold integer; sym record;
begin
 for ca in select * from clinops_cases where state in ('NEW','IN_REVIEW','FOLLOW_UP','APPROVED') loop
  if ca.state in ('NEW','IN_REVIEW','FOLLOW_UP') and ca.response_started_at<now()-interval '30 minutes' and (ca.severity in ('Severe','Life-threatening','Unassessed') or ca.urgency in ('Urgent','Emergency')) then
   threshold=case when ca.response_started_at<now()-interval '120 minutes' then 120 when ca.response_started_at<now()-interval '60 minutes' then 60 else 30 end;
   perform clinops_alert(ca.hospital_id,ca.id,'Response time alert','An urgent or unassessed case still needs a decision. Open case '||left(ca.id::text,8)||'.','sla:'||ca.id||':'||ca.response_started_at||':'||threshold);
  end if;
  if ca.regulatory_deadline is not null and ca.regulatory_deadline<now()+interval '48 hours' then
   threshold=case when ca.regulatory_deadline<now() then 0 when ca.regulatory_deadline<now()+interval '24 hours' then 24 else 48 end;
   perform clinops_alert(ca.hospital_id,ca.id,case when threshold=0 then 'Reporting deadline missed' else 'Reporting deadline approaching' end,
    'Open case '||left(ca.id::text,8)||' to review its approved reporting deadline.','deadline:'||ca.id||':'||ca.regulatory_deadline||':'||threshold);
  end if;
 end loop;
 -- Exploratory signals use human-reviewed reports only; one open signal per symptom.
 for sym in
 select c.hospital_id,c.trial_id,lower(trim(s.value)) symptom,jsonb_agg(distinct c.participant_id) patients,jsonb_agg(distinct c.id) cases
 from clinops_cases c cross join lateral jsonb_array_elements_text(c.symptoms) s
 where c.reviewed_assessment is not null and c.state in ('APPROVED','SUBMITTED','CLOSED') and c.first_received_at>now()-interval '72 hours' and trim(s.value)<>''
 group by c.hospital_id,c.trial_id,lower(trim(s.value)) having count(distinct c.participant_id)>=3
 loop
  if exists(select 1 from clinops_signals where hospital_id=sym.hospital_id and trial_id=sym.trial_id and symptom=sym.symptom and state in ('DISMISSED','CLOSED') and case_ids @> sym.cases) then continue; end if;
  insert into clinops_signals(hospital_id,trial_id,symptom,participant_ids,case_ids)
  values(sym.hospital_id,sym.trial_id,sym.symptom,sym.patients,sym.cases)
  on conflict(hospital_id,trial_id,symptom) where state in ('OPEN','INVESTIGATING')
  do update set participant_ids=excluded.participant_ids,case_ids=excluded.case_ids,updated_at=now();
 end loop;
 delete from clinops_rate_limits where window_start<now()-interval '1 day';
end $$;
revoke all on function clinops_alert(uuid,uuid,text,text,text),clinops_complete_assessment(uuid,uuid,jsonb,text),clinops_monitor() from public,anon,authenticated;
grant execute on function clinops_alert(uuid,uuid,text,text,text),clinops_complete_assessment(uuid,uuid,jsonb,text),clinops_monitor() to service_role;

-- Audit entries are append-only, including for service-role requests.
create or replace function clinops_private.immutable_audit() returns trigger language plpgsql set search_path=pg_catalog as $$
begin raise exception 'Audit entries cannot be changed'; end $$;
drop trigger if exists clinops_immutable_audit on clinops_audit;
create trigger clinops_immutable_audit before update or delete on clinops_audit for each row execute function clinops_private.immutable_audit();

create or replace function public.clinops_link_ingress(h uuid,record_id uuid,p uuid,actor uuid) returns void language plpgsql set search_path=public as $$
declare r clinops_unmatched; begin
 perform 1 from clinops_memberships where id=actor and hospital_id=h and active and role in ('admin','staff'); if not found then raise exception 'Invalid staff'; end if;
 perform 1 from clinops_participants where id=p and hospital_id=h; if not found then raise exception 'Invalid participant'; end if;
 select * into strict r from clinops_unmatched where id=record_id and hospital_id=h for update;
 if r.resolved or r.state='running' then raise exception 'Ingress conflict'; end if;
 update clinops_unmatched set participant_id=p,state='pending',attempts=0,available_at=now(),last_error=null where id=record_id;
 insert into clinops_audit(hospital_id,actor_id,action,details) values(h,actor,'SENDER_LINKED',jsonb_build_object('record_id',record_id,'participant_id',p));
end $$;
create or replace function public.clinops_deactivate(h uuid,target uuid,actor uuid) returns void language plpgsql set search_path=public as $$
declare m clinops_memberships; begin
 perform pg_advisory_xact_lock(hashtextextended(h::text,0));
 perform 1 from clinops_memberships where id=actor and hospital_id=h and active and role='admin'; if not found or target=actor then raise exception 'Invalid administrator'; end if;
 select * into strict m from clinops_memberships where id=target and hospital_id=h for update;
 if m.role='admin' and (select count(*) from clinops_memberships where hospital_id=h and active and role='admin')<=1 then raise exception 'Keep an active administrator'; end if;
 update clinops_memberships set active=false,session_valid_after=now() where id=target;
 insert into clinops_audit(hospital_id,actor_id,action,details) values(h,actor,'ACCOUNT_DEACTIVATED',jsonb_build_object('membership_id',target));
end $$;
create or replace function public.clinops_analytics(h uuid) returns jsonb language sql stable set search_path=public as $$
 select jsonb_build_object('total',(select count(*) from clinops_cases where hospital_id=h),'participants',(select count(*) from clinops_participants where hospital_id=h),
 'states',coalesce((select jsonb_object_agg(state,n) from (select state,count(*) n from clinops_cases where hospital_id=h group by state) a),'{}'),
 'severities',coalesce((select jsonb_object_agg(severity,n) from (select severity,count(*) n from clinops_cases where hospital_id=h group by severity) a),'{}'),
 'channels',coalesce((select jsonb_object_agg(channel,n) from (select channel,count(*) n from clinops_messages where hospital_id=h and direction='inbound' group by channel) a),'{}'),
 'daily',coalesce((select jsonb_agg(a order by "day") from (select first_received_at::date "day",count(*) reports from clinops_cases where hospital_id=h and first_received_at>=now()-interval '30 days' group by first_received_at::date) a),'[]'));
$$;
revoke all on function clinops_link_ingress(uuid,uuid,uuid,uuid),clinops_deactivate(uuid,uuid,uuid),clinops_analytics(uuid) from public,anon,authenticated;
grant execute on function clinops_link_ingress(uuid,uuid,uuid,uuid),clinops_deactivate(uuid,uuid,uuid),clinops_analytics(uuid) to service_role;
create or replace function public.clinops_stats(h uuid) returns jsonb language sql stable set search_path=public as $$
 select jsonb_build_object('total',count(*),'new',count(*) filter(where state='NEW'),'in_review',count(*) filter(where state='IN_REVIEW'),
 'follow_up',count(*) filter(where state='FOLLOW_UP'),'urgent',count(*) filter(where priority_rank<=1 and state not in ('CLOSED','REJECTED')),
 'manual',count(*) filter(where assessment_state='MANUAL_REQUIRED')) from clinops_cases where hospital_id=h;
$$;
revoke all on function clinops_stats(uuid) from public,anon,authenticated;
grant execute on function clinops_stats(uuid) to service_role;
commit;
