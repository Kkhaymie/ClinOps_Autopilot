begin;
alter table public.clinops_integrations drop constraint if exists clinops_integrations_provider_check;
alter table public.clinops_integrations add constraint clinops_integrations_provider_check check(provider in ('email','whatsapp','sms','telegram','voice','ussd'));
alter table public.clinops_integrations add column adapter text not null default 'gateway' check(adapter in ('gateway','meta','telegram','africastalking','smtp'));
alter table public.clinops_integrations add column public_address text not null default '';
alter table public.clinops_messages add column response_kind text not null default 'human';
alter table public.clinops_messages add column integration_id uuid references public.clinops_integrations;
alter table public.clinops_messages add column reply_address text;
alter table public.clinops_outbox add column message_id uuid references public.clinops_messages;
alter table public.clinops_outbox add column purpose text not null default 'reply';
alter table public.clinops_outbox add column delivery_status text not null default 'queued' check(delivery_status in ('queued','accepted','delivered','failed','unknown'));
alter table public.clinops_unmatched add column case_id uuid references public.clinops_cases;
alter table public.clinops_unmatched add column participant_code text;
alter table public.clinops_unmatched add column urgent boolean not null default false;
create table public.clinops_alert_subscriptions (
 id uuid primary key default gen_random_uuid(), hospital_id uuid not null references public.clinops_hospitals,
 membership_id uuid not null references public.clinops_memberships on delete cascade,
 integration_id uuid not null references public.clinops_integrations, destination text not null,
 enabled boolean not null default true, consented_at timestamptz not null default now(),
 created_at timestamptz not null default now(), unique(membership_id,integration_id)
);
create table public.clinops_guidance (
 id uuid primary key default gen_random_uuid(),hospital_id uuid not null references public.clinops_hospitals,
 trial_id uuid not null, title text not null, body text not null, version text not null,
 approved_by uuid not null references public.clinops_memberships, approved_at timestamptz not null default now(),
 active boolean not null default true, foreign key(hospital_id,trial_id) references public.clinops_trials(hospital_id,id)
);
alter table public.clinops_alert_subscriptions enable row level security;
alter table public.clinops_guidance enable row level security;
revoke all on public.clinops_alert_subscriptions,public.clinops_guidance from public,anon,authenticated;
grant all on public.clinops_alert_subscriptions,public.clinops_guidance to service_role;

-- Unverified routine events stay in the workspace. External alerts require an explicit subscription.
create or replace function public.clinops_alert(h uuid,c uuid,title_text text,body_text text,key_text text) returns void
language plpgsql security invoker set search_path=public,extensions as $$
declare notification_id uuid; eligible boolean;
begin
 insert into clinops_notifications(hospital_id,case_id,title,body,dedupe_key) values(h,c,title_text,body_text,key_text)
 on conflict(dedupe_key) do nothing returning id into notification_id;
 if notification_id is null then return; end if;
 select exists(select 1 from clinops_cases where id=c and hospital_id=h and
 ((reviewed_assessment is not null and category in ('AE','SAE')) or urgency in ('Urgent','Emergency')
 or ai_assessment->>'urgency' in ('Urgent','Emergency') or severity='Life-threatening')) into eligible;
 if not eligible and key_text not like 'urgent-ingress:%' then return; end if;
 insert into clinops_outbox(hospital_id,case_id,integration_id,channel,destination,body,dedupe_key,purpose)
 select h,c,i.id,i.provider,s.destination,
 title_text||'. Open your secure ClinOps workspace'||case when c is null then ' / Operations.' else ' / case '||c::text||'.' end,
 key_text||':'||s.id,'staff_alert'
 from clinops_alert_subscriptions s join clinops_integrations i on i.id=s.integration_id and i.hospital_id=s.hospital_id
 join clinops_memberships m on m.id=s.membership_id and m.hospital_id=s.hospital_id
 where s.hospital_id=h and s.enabled and i.enabled and m.active and m.role in ('admin','staff')
 and i.provider in ('email','telegram','whatsapp')
 on conflict(dedupe_key) do nothing;
end $$;

create function public.clinops_capture(i uuid,source text,sender_address text,text_body text,media_items jsonb,code text default null,is_urgent boolean default false)
returns jsonb language plpgsql security invoker set search_path=public,extensions as $$
declare cfg clinops_integrations; r clinops_unmatched; receipt text;
begin
 select * into strict cfg from clinops_integrations where id=i and enabled;
 perform pg_advisory_xact_lock(hashtextextended(i::text||source,0));
 select * into r from clinops_unmatched where integration_id=i and source_id=source;
 if found then
  if r.sender<>sender_address or r.body<>text_body or r.media<>media_items then raise exception 'Conflicting provider event'; end if;
  return jsonb_build_object('received',true,'duplicate',true,'receipt_id',r.id);
 end if;
 insert into clinops_unmatched(hospital_id,integration_id,source_id,sender,body,media,participant_code,urgent)
 values(cfg.hospital_id,i,source,sender_address,text_body,media_items,upper(code),is_urgent) returning * into r;
 receipt='Your report has been received. Ref: '||left(r.id::text,8)||'. Your study team will review it. For urgent medical help, do not wait for a reply.';
 -- USSD acknowledges within the saved session; it is not an outbound messaging channel.
 if cfg.provider<>'ussd' then
  insert into clinops_outbox(hospital_id,integration_id,channel,destination,body,dedupe_key,purpose)
  values(cfg.hospital_id,i,cfg.provider,sender_address,receipt,'receipt:'||r.id,'receipt');
 end if;
 if is_urgent then
  perform clinops_alert(cfg.hospital_id,null,'Urgent report awaiting identification','Review the original report in Operations.','urgent-ingress:'||r.id);
 end if;
 return jsonb_build_object('received',true,'queued',true,'receipt_id',r.id,'acknowledgement',receipt);
end $$;

-- Portal receipt and external human replies are archived and queued in the same transaction as the message.
create function public.clinops_message_delivery() returns trigger language plpgsql security invoker set search_path=public,extensions as $$
declare previous clinops_messages; receipt text;
begin
 if new.direction='inbound' and new.channel='portal' then
  receipt='Your report has been received. Ref: '||left(new.case_id::text,8)||'. Your study team will review it. For urgent medical help, do not wait for a reply.';
  insert into clinops_messages(hospital_id,case_id,direction,channel,body,idempotency_key,request_fingerprint,response_kind)
  values(new.hospital_id,new.case_id,'outbound','portal',receipt,'receipt:'||new.id,encode(digest(receipt,'sha256'),'hex'),'receipt');
 elsif new.direction='outbound' and new.response_kind='human' then
  select * into previous from clinops_messages where case_id=new.case_id and hospital_id=new.hospital_id and direction='inbound' order by created_at desc,id desc limit 1;
  if previous.integration_id is not null and previous.reply_address is not null and previous.channel not in ('portal','ussd','voice') then
   insert into clinops_outbox(hospital_id,case_id,integration_id,channel,destination,body,dedupe_key,message_id,purpose)
   values(new.hospital_id,new.case_id,previous.integration_id,previous.channel,previous.reply_address,new.body,'reply:'||new.id,new.id,'reply');
  elsif previous.channel in ('ussd','voice') then
   perform clinops_alert(new.hospital_id,new.case_id,'Phone follow-up required','This participant reported through a callback channel.','callback:'||new.id);
  end if;
 end if;
 return new;
end $$;
create trigger clinops_message_delivery after insert on public.clinops_messages for each row execute function public.clinops_message_delivery();

create function public.clinops_verified_alert() returns trigger language plpgsql security invoker set search_path=public,extensions as $$
begin
 if new.state='APPROVED' and old.state is distinct from 'APPROVED' and new.category in ('AE','SAE') and new.reviewed_assessment is not null then
  perform clinops_alert(new.hospital_id,new.id,'Verified adverse event','A reviewed case needs your attention.','verified:'||new.id||':'||new.version);
 end if;
 return new;
end $$;
create trigger clinops_verified_alert after update on public.clinops_cases for each row execute function public.clinops_verified_alert();

create function public.clinops_finish_ingress(record_id uuid,token uuid,c uuid,msg uuid) returns void
language plpgsql security invoker set search_path=public,extensions as $$
declare r clinops_unmatched; cfg clinops_integrations; reply_msg uuid; receipt text;
begin
 select * into strict r from clinops_unmatched where id=record_id and lease_token=token and state='running' for update;
 select * into strict cfg from clinops_integrations where id=r.integration_id and hospital_id=r.hospital_id;
 if not exists(select 1 from clinops_cases where id=c and hospital_id=r.hospital_id) then raise exception 'Invalid case'; end if;
 update clinops_messages set integration_id=cfg.id,reply_address=r.sender where id=msg and case_id=c and hospital_id=r.hospital_id;
 if not found then raise exception 'Invalid message'; end if;
 select body into receipt from clinops_outbox where dedupe_key='receipt:'||r.id;
 receipt=coalesce(receipt,'Your report has been received. Your study team will review it. For urgent medical help, do not wait for a reply.');
 insert into clinops_messages(hospital_id,case_id,direction,channel,body,idempotency_key,request_fingerprint,response_kind)
 values(r.hospital_id,c,'outbound',cfg.provider,receipt,'external-receipt:'||r.id,encode(digest(receipt,'sha256'),'hex'),'receipt')
 on conflict(hospital_id,idempotency_key) do nothing returning id into reply_msg;
 update clinops_outbox set case_id=c,message_id=reply_msg where dedupe_key='receipt:'||r.id;
 update clinops_unmatched set resolved=true,case_id=c,state='done',lease_until=null,lease_token=null where id=r.id;
 if r.urgent then
  update clinops_cases set urgency='Urgent',version=version+1 where id=c and reviewed_assessment is null;
  perform clinops_alert(r.hospital_id,c,'Urgent participant report','Review the participant report.','urgent-case:'||r.id);
 end if;
end $$;

create function public.clinops_save_reply(h uuid,c uuid,actor uuid,expected_version integer,reply text) returns uuid
language plpgsql security invoker set search_path=public,extensions as $$
declare ca clinops_cases; msg uuid;
begin
 if trim(reply)='' or length(reply)>10000 then raise exception 'Reply required'; end if;
 if not exists(select 1 from clinops_memberships where id=actor and hospital_id=h and active and role in ('admin','staff')) then raise exception 'Invalid membership'; end if;
 select * into strict ca from clinops_cases where id=c and hospital_id=h for update;
 if ca.version<>expected_version then raise exception 'CASE_CONFLICT'; end if;
 insert into clinops_messages(hospital_id,case_id,sender_membership_id,direction,channel,body,idempotency_key,request_fingerprint)
 values(h,c,actor,'outbound','portal',reply,'reply:'||c||':'||ca.version,encode(digest(reply,'sha256'),'hex')) returning id into msg;
 update clinops_cases set version=version+1,updated_at=now() where id=c;
 insert into clinops_audit(hospital_id,actor_id,case_id,action,details) values(h,actor,c,'REPLY_APPROVED',jsonb_build_object('message_id',msg));
 return msg;
end $$;
revoke all on function public.clinops_capture(uuid,text,text,text,jsonb,text,boolean),public.clinops_message_delivery(),public.clinops_verified_alert(),public.clinops_finish_ingress(uuid,uuid,uuid,uuid),public.clinops_save_reply(uuid,uuid,uuid,integer,text) from public,anon,authenticated;
grant execute on function public.clinops_capture(uuid,text,text,text,jsonb,text,boolean),public.clinops_message_delivery(),public.clinops_verified_alert(),public.clinops_finish_ingress(uuid,uuid,uuid,uuid),public.clinops_save_reply(uuid,uuid,uuid,integer,text) to service_role;
-- Supabase installs pgcrypto in extensions, not public. Existing reply transitions also need it.
alter function public.clinops_transition(uuid,uuid,uuid,integer,text,jsonb,text) set search_path=public,extensions;
commit;
