-- Follow-up for installations where the hospital schema is already applied.
begin;
alter function clinops_private.immutable_audit() set search_path=pg_catalog;
-- Supabase's optional event trigger is an internal DDL hook, not a public RPC.
do $$
begin
 if to_regprocedure('public.rls_auto_enable()') is not null then
  revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
 end if;
end;
$$;
commit;
