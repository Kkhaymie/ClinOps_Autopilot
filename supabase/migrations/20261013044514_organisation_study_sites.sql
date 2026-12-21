begin;
-- Existing hospital_id/trial_id keys remain stable compatibility identifiers.
alter table public.clinops_hospitals add column organisation_type text not null default 'research_organisation' check(organisation_type in ('research_organisation','sponsor','cro','academic','site_network','other'));
alter table public.clinops_memberships add column access_scope text not null default 'site' check(access_scope in ('organisation','site'));
update public.clinops_memberships set access_scope='organisation' where role='admin';
alter table public.clinops_memberships add constraint clinops_membership_org_key unique(hospital_id,id);
alter table public.clinops_trials add column sponsor_name text not null default '';
alter table public.clinops_trials add column cro_name text not null default '';
create table public.clinops_sites (
 id uuid primary key default gen_random_uuid(),hospital_id uuid not null references public.clinops_hospitals,
 name text not null,site_code text not null,city text not null default '',support_phone text not null default '',support_email text not null default '',
 active boolean not null default true,is_primary boolean not null default false,created_at timestamptz not null default now(),
 unique(hospital_id,id),unique(hospital_id,site_code)
);
create unique index clinops_one_primary_site on public.clinops_sites(hospital_id) where is_primary;
create table public.clinops_study_sites (
 hospital_id uuid not null,trial_id uuid not null,site_id uuid not null,primary key(trial_id,site_id),
 foreign key(hospital_id,trial_id) references public.clinops_trials(hospital_id,id),
 foreign key(hospital_id,site_id) references public.clinops_sites(hospital_id,id)
);
create table public.clinops_site_memberships (
 hospital_id uuid not null,membership_id uuid not null,site_id uuid not null,primary key(membership_id,site_id),
 foreign key(hospital_id,membership_id) references public.clinops_memberships(hospital_id,id) on delete cascade,
 foreign key(hospital_id,site_id) references public.clinops_sites(hospital_id,id)
);
insert into public.clinops_sites(hospital_id,name,site_code,city,support_phone,support_email,is_primary)
select id,name||' — primary research site','PRIMARY',city,support_phone,support_email,true from public.clinops_hospitals;
insert into public.clinops_study_sites(hospital_id,trial_id,site_id) select t.hospital_id,t.id,s.id from public.clinops_trials t join public.clinops_sites s on s.hospital_id=t.hospital_id and s.is_primary;
insert into public.clinops_site_memberships(hospital_id,membership_id,site_id) select m.hospital_id,m.id,s.id from public.clinops_memberships m join public.clinops_sites s on s.hospital_id=m.hospital_id and s.is_primary where m.role='staff';
alter table public.clinops_participants add column site_id uuid;
update public.clinops_participants p set site_id=s.id from public.clinops_sites s where s.hospital_id=p.hospital_id and s.is_primary;
alter table public.clinops_participants alter column site_id set not null;
alter table public.clinops_participants add constraint clinops_participant_site foreign key(hospital_id,site_id) references public.clinops_sites(hospital_id,id);
alter table public.clinops_participants add constraint clinops_participant_study_site foreign key(trial_id,site_id) references public.clinops_study_sites(trial_id,site_id);
alter table public.clinops_cases add column site_id uuid;
update public.clinops_cases c set site_id=p.site_id from public.clinops_participants p where p.id=c.participant_id;
alter table public.clinops_cases alter column site_id set not null;
alter table public.clinops_cases add constraint clinops_case_site foreign key(hospital_id,site_id) references public.clinops_sites(hospital_id,id);
alter table public.clinops_integrations add column site_id uuid;
alter table public.clinops_integrations add constraint clinops_integration_site foreign key(hospital_id,site_id) references public.clinops_sites(hospital_id,id);
do $$ declare t text; begin foreach t in array array['clinops_jobs','clinops_outbox','clinops_notifications','clinops_unmatched'] loop
 execute format('alter table public.%I add column site_id uuid',t);
 execute format('alter table public.%I add foreign key(hospital_id,site_id) references public.clinops_sites(hospital_id,id)',t);
 execute format('update public.%I q set site_id=c.site_id from public.clinops_cases c where q.case_id=c.id',t);
 execute format('create index %I on public.%I(hospital_id,site_id)',t||'_site_scope',t);
 end loop; end $$;
create index clinops_participant_site_scope on public.clinops_participants(hospital_id,site_id);
create index clinops_case_site_scope on public.clinops_cases(hospital_id,site_id,state);
create index clinops_study_site_scope on public.clinops_study_sites(hospital_id,site_id);
do $$ declare t text; begin foreach t in array array['clinops_sites','clinops_study_sites','clinops_site_memberships'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from public,anon,authenticated',t);
 execute format('grant all on public.%I to service_role',t);
 end loop; end $$;

-- Compatibility defaults apply to old workers/API requests as well as new bootstrap runs.
create function public.clinops_org_defaults() returns trigger language plpgsql security invoker set search_path=public as $$
begin
 if tg_table_name='clinops_hospitals' then
  insert into clinops_sites(hospital_id,name,site_code,city,is_primary) values(new.id,new.name||' — primary research site','PRIMARY',new.city,true);
 elsif tg_table_name='clinops_trials' then
  insert into clinops_study_sites(hospital_id,trial_id,site_id) select new.hospital_id,new.id,id from clinops_sites where hospital_id=new.hospital_id and is_primary;
 end if;
 return new;
end $$;
create trigger clinops_org_defaults after insert on public.clinops_hospitals for each row execute function public.clinops_org_defaults();
create trigger clinops_study_defaults after insert on public.clinops_trials for each row execute function public.clinops_org_defaults();
create function public.clinops_site_defaults() returns trigger language plpgsql security invoker set search_path=public as $$
declare participant clinops_participants;
begin
 if tg_table_name='clinops_memberships' then
  if new.role='admin' then new.access_scope='organisation'; end if;
 elsif tg_table_name='clinops_participants' then
  if new.site_id is null then select id into new.site_id from clinops_sites where hospital_id=new.hospital_id and is_primary; end if;
 elsif tg_table_name='clinops_cases' then
  select * into strict participant from clinops_participants where id=new.participant_id and hospital_id=new.hospital_id;
  if new.trial_id<>participant.trial_id or (new.site_id is not null and new.site_id<>participant.site_id) then raise exception 'Participant study/site mismatch'; end if;
  new.site_id=participant.site_id;
 else
  if new.case_id is not null then select site_id into new.site_id from clinops_cases where id=new.case_id and hospital_id=new.hospital_id;
  elsif tg_table_name='clinops_unmatched' then select site_id into new.site_id from clinops_integrations where id=new.integration_id and hospital_id=new.hospital_id;
  end if;
 end if;
 return new;
end $$;
create trigger clinops_membership_scope before insert or update on public.clinops_memberships for each row execute function public.clinops_site_defaults();
create trigger clinops_participant_scope before insert or update on public.clinops_participants for each row execute function public.clinops_site_defaults();
create trigger clinops_case_scope before insert or update on public.clinops_cases for each row execute function public.clinops_site_defaults();
do $$ declare t text; begin foreach t in array array['clinops_jobs','clinops_outbox','clinops_notifications','clinops_unmatched'] loop
 execute format('create trigger clinops_record_scope before insert or update on public.%I for each row execute function public.clinops_site_defaults()',t);
 end loop; end $$;

create function public.clinops_member_can_site(h uuid,actor uuid,s uuid) returns boolean language sql stable security invoker set search_path=public as $$
select exists(select 1 from clinops_memberships m where m.id=actor and m.hospital_id=h and m.active and m.role in ('admin','staff') and
 (m.role='admin' or m.access_scope='organisation' or exists(select 1 from clinops_site_memberships a join clinops_sites si on si.id=a.site_id where a.membership_id=m.id and a.hospital_id=h and a.site_id=s and si.active)));
$$;
create or replace function clinops_private.owns_case(c uuid) returns boolean language sql stable security definer set search_path='' as $$
select exists(select 1 from public.clinops_cases ca join public.clinops_participants p on p.id=ca.participant_id join public.clinops_memberships m on m.id=p.membership_id where ca.id=c and m.user_id=auth.uid() and m.active)
 or exists(select 1 from public.clinops_cases ca join public.clinops_memberships m on m.hospital_id=ca.hospital_id where ca.id=c and m.user_id=auth.uid() and m.active and m.role in ('admin','staff') and
 (m.role='admin' or m.access_scope='organisation' or exists(select 1 from public.clinops_site_memberships a join public.clinops_sites si on si.id=a.site_id where a.membership_id=m.id and a.hospital_id=ca.hospital_id and a.site_id=ca.site_id and si.active)));
$$;
drop policy clinops_case_read on public.clinops_cases;
drop policy clinops_message_read on public.clinops_messages;
create policy clinops_case_read on public.clinops_cases for select to authenticated using(clinops_private.owns_case(id));
create policy clinops_message_read on public.clinops_messages for select to authenticated using(clinops_private.owns_case(case_id));

create function public.clinops_create_study(h uuid,actor uuid,data jsonb,sites uuid[]) returns jsonb language plpgsql security invoker set search_path=public as $$
declare study clinops_trials; site uuid;
begin
 perform 1 from clinops_memberships where id=actor and hospital_id=h and active and role='admin'; if not found then raise exception 'Administrator required'; end if;
 if cardinality(sites)=0 then select array[id] into sites from clinops_sites where hospital_id=h and is_primary and active; end if;
 if cardinality(sites) is null or cardinality(sites)=0 then raise exception 'Active research site required'; end if;
 foreach site in array sites loop perform 1 from clinops_sites where id=site and hospital_id=h and active; if not found then raise exception 'Invalid research site'; end if; end loop;
 insert into clinops_trials(hospital_id,name,drug_name,protocol_reference,sponsor_name,cro_name) values(h,data->>'name',coalesce(data->>'drug_name',''),coalesce(data->>'protocol_reference',''),coalesce(data->>'sponsor_name',''),coalesce(data->>'cro_name','')) returning * into study;
 delete from clinops_study_sites where trial_id=study.id;
 insert into clinops_study_sites(hospital_id,trial_id,site_id) select h,study.id,unnest(sites) on conflict do nothing;
 insert into clinops_audit(hospital_id,actor_id,action,details) values(h,actor,'STUDY_CREATED',jsonb_build_object('study_id',study.id,'site_ids',sites));
 return to_jsonb(study);
end $$;
create function public.clinops_set_member_scope(h uuid,actor uuid,target uuid,scope text,sites uuid[]) returns void language plpgsql security invoker set search_path=public as $$
declare site uuid;
begin
 perform 1 from clinops_memberships where id=actor and hospital_id=h and active and role='admin'; if not found then raise exception 'Administrator required'; end if;
 perform 1 from clinops_memberships where id=target and hospital_id=h and role='staff'; if not found then raise exception 'Staff member required'; end if;
 if scope not in ('site','organisation') or (scope='site' and coalesce(cardinality(sites),0)=0) then raise exception 'Choose staff access scope and sites'; end if;
 foreach site in array sites loop perform 1 from clinops_sites where id=site and hospital_id=h and active; if not found then raise exception 'Invalid research site'; end if; end loop;
 update clinops_memberships set access_scope=scope,session_valid_after=now() where id=target;
 delete from clinops_site_memberships where membership_id=target;
 if scope='site' then insert into clinops_site_memberships(hospital_id,membership_id,site_id) select h,target,unnest(sites) on conflict do nothing; end if;
 insert into clinops_audit(hospital_id,actor_id,action,details) values(h,actor,'STAFF_SCOPE_CHANGED',jsonb_build_object('membership_id',target,'access_scope',scope,'site_ids',sites));
end $$;

create function public.clinops_scope_summary(h uuid,actor uuid) returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare stats jsonb; analytics jsonb;
begin
 perform 1 from clinops_memberships where id=actor and hospital_id=h and active and role in ('admin','staff'); if not found then raise exception 'Staff required'; end if;
 with accessible as (select * from clinops_cases where hospital_id=h and clinops_member_can_site(h,actor,site_id))
 select jsonb_build_object('total',count(*),'new',count(*) filter(where state='NEW'),'in_review',count(*) filter(where state='IN_REVIEW'),'follow_up',count(*) filter(where state='FOLLOW_UP'),'urgent',count(*) filter(where priority_rank<=1 and state not in ('CLOSED','REJECTED')),'manual',count(*) filter(where assessment_state='MANUAL_REQUIRED')) into stats from accessible;
 with accessible as (select * from clinops_cases where hospital_id=h and clinops_member_can_site(h,actor,site_id))
 select jsonb_build_object('total',(select count(*) from accessible),'participants',(select count(*) from clinops_participants where hospital_id=h and clinops_member_can_site(h,actor,site_id)),
 'states',coalesce((select jsonb_object_agg(state,n) from (select state,count(*) n from accessible group by state) a),'{}'),
 'severities',coalesce((select jsonb_object_agg(severity,n) from (select severity,count(*) n from accessible group by severity) a),'{}'),
 'channels',coalesce((select jsonb_object_agg(channel,n) from (select m.channel,count(*) n from clinops_messages m join accessible c on c.id=m.case_id where m.direction='inbound' group by m.channel) a),'{}'),
 'daily',coalesce((select jsonb_agg(a order by "day") from (select first_received_at::date "day",count(*) reports from accessible where first_received_at>=now()-interval '30 days' group by first_received_at::date) a),'[]')) into analytics;
 return jsonb_build_object('stats',stats,'analytics',analytics);
end $$;

-- Route external alerts to responsible site teams plus the organisation oversight team.
create or replace function public.clinops_alert(h uuid,c uuid,title_text text,body_text text,key_text text) returns void
language plpgsql security invoker set search_path=public as $$
declare notification_id uuid; eligible boolean; site uuid;
begin
 select site_id into site from clinops_cases where id=c and hospital_id=h;
 if c is null and (key_text like 'urgent-ingress:%' or key_text like 'unmatched:%') then select site_id into site from clinops_unmatched where id=split_part(key_text,':',2)::uuid and hospital_id=h; end if;
 insert into clinops_notifications(hospital_id,case_id,site_id,title,body,dedupe_key) values(h,c,site,title_text,body_text,key_text) on conflict(dedupe_key) do nothing returning id into notification_id;
 if notification_id is null then return; end if;
 select exists(select 1 from clinops_cases where id=c and hospital_id=h and ((reviewed_assessment is not null and category in ('AE','SAE')) or urgency in ('Urgent','Emergency') or ai_assessment->>'urgency' in ('Urgent','Emergency') or severity='Life-threatening')) into eligible;
 if not eligible and key_text not like 'urgent-ingress:%' then return; end if;
 insert into clinops_outbox(hospital_id,case_id,site_id,integration_id,channel,destination,body,dedupe_key,purpose)
 select h,c,site,i.id,i.provider,s.destination,title_text||'. Open your secure ClinOps workspace'||case when c is null then ' / Operations.' else ' / case '||c::text||'.' end,key_text||':'||s.id,'staff_alert'
 from clinops_alert_subscriptions s join clinops_integrations i on i.id=s.integration_id and i.hospital_id=s.hospital_id join clinops_memberships m on m.id=s.membership_id and m.hospital_id=s.hospital_id
 where s.hospital_id=h and s.enabled and i.enabled and m.active and m.role in ('admin','staff') and i.provider in ('email','telegram','whatsapp') and clinops_member_can_site(h,m.id,site)
 on conflict(dedupe_key) do nothing;
end $$;
revoke all on function public.clinops_org_defaults(),public.clinops_site_defaults(),public.clinops_member_can_site(uuid,uuid,uuid),public.clinops_create_study(uuid,uuid,jsonb,uuid[]),public.clinops_set_member_scope(uuid,uuid,uuid,text,uuid[]),public.clinops_scope_summary(uuid,uuid) from public,anon,authenticated;
grant execute on function public.clinops_org_defaults(),public.clinops_site_defaults(),public.clinops_member_can_site(uuid,uuid,uuid),public.clinops_create_study(uuid,uuid,jsonb,uuid[]),public.clinops_set_member_scope(uuid,uuid,uuid,text,uuid[]),public.clinops_scope_summary(uuid,uuid) to service_role;
-- Server-only RPCs also validate site authority, so alternate API callers cannot bypass the workflow.
alter function public.clinops_submit(uuid,uuid,uuid,uuid,text,text,text,text,uuid[]) rename to clinops_submit_organisation_base;
create function public.clinops_submit(h uuid,p uuid,actor uuid,c uuid,text_body text,ch text,idem text,fingerprint text,attachment_ids uuid[] default '{}') returns jsonb language plpgsql security invoker set search_path=public as $$
declare participant clinops_participants; member clinops_memberships; integration clinops_integrations;
begin
 select * into strict participant from clinops_participants where id=p and hospital_id=h;
 if actor is not null then
  select * into member from clinops_memberships where id=actor and hospital_id=h and active;
  if not found then raise exception 'Invalid membership'; end if;
  if (member.role='participant' and participant.membership_id<>actor) or (member.role<>'participant' and not clinops_member_can_site(h,actor,participant.site_id)) then raise exception 'Invalid membership site'; end if;
 elsif idem like 'external:%' then
  select * into strict integration from clinops_integrations where id=split_part(idem,':',2)::uuid and hospital_id=h;
  if integration.site_id is not null and integration.site_id<>participant.site_id then raise exception 'Wrong research site'; end if;
 end if;
 return clinops_submit_organisation_base(h,p,actor,c,text_body,ch,idem,fingerprint,attachment_ids);
end $$;
alter function public.clinops_transition(uuid,uuid,uuid,integer,text,jsonb,text) rename to clinops_transition_organisation_base;
create function public.clinops_transition(h uuid,c uuid,actor uuid,expected_version integer,new_state text,changes jsonb,reply text default '') returns jsonb language plpgsql security invoker set search_path=public as $$
declare ca clinops_cases;
begin
 select * into strict ca from clinops_cases where id=c and hospital_id=h;
 if not clinops_member_can_site(h,actor,ca.site_id) then raise exception 'Invalid membership site'; end if;
 if changes->>'assigned_to' is not null and not clinops_member_can_site(h,(changes->>'assigned_to')::uuid,ca.site_id) then raise exception 'Invalid assignee site'; end if;
 return clinops_transition_organisation_base(h,c,actor,expected_version,new_state,changes,reply);
end $$;
alter function public.clinops_save_reply(uuid,uuid,uuid,integer,text) rename to clinops_save_reply_organisation_base;
create function public.clinops_save_reply(h uuid,c uuid,actor uuid,expected_version integer,reply text) returns uuid language plpgsql security invoker set search_path=public as $$
declare ca clinops_cases;
begin
 select * into strict ca from clinops_cases where id=c and hospital_id=h;
 if not clinops_member_can_site(h,actor,ca.site_id) then raise exception 'Invalid membership site'; end if;
 return clinops_save_reply_organisation_base(h,c,actor,expected_version,reply);
end $$;
revoke all on function public.clinops_submit(uuid,uuid,uuid,uuid,text,text,text,text,uuid[]),public.clinops_transition(uuid,uuid,uuid,integer,text,jsonb,text),public.clinops_save_reply(uuid,uuid,uuid,integer,text) from public,anon,authenticated;
grant execute on function public.clinops_submit(uuid,uuid,uuid,uuid,text,text,text,text,uuid[]),public.clinops_transition(uuid,uuid,uuid,integer,text,jsonb,text),public.clinops_save_reply(uuid,uuid,uuid,integer,text) to service_role;

commit;
