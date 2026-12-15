-- Deny the Data API. No policies are created, so anon and authenticated can read nothing.
-- The Talos API connects as the database owner and bypasses row security.
-- Do not FORCE row level security. FORCE would also bind the owner.

do $$
declare
  rel record;
begin
  for rel in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
  loop
    execute format('alter table public.%I enable row level security', rel.relname);
    execute format('revoke all on table public.%I from anon, authenticated, public', rel.relname);
  end loop;
end $$;

revoke all on all sequences in schema public from anon, authenticated, public;
alter default privileges in schema public revoke all on tables from anon, authenticated, public;
alter default privileges in schema public revoke all on sequences from anon, authenticated, public;
