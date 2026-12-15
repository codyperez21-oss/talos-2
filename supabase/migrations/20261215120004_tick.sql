-- Five-minute release of approved texts. pg_cron calls the Edge Function through pg_net.
-- The URL and secret stay empty until you set them. An empty URL does not call out.
-- If this migration fails, enable pg_cron and pg_net in Database → Extensions and run it again,
-- or schedule the function from the Supabase dashboard (see docs/DEPLOY.md).

create extension if not exists pg_cron;
create extension if not exists pg_net;

create table if not exists public.tick_config (
  id text primary key,
  function_url text not null default '',
  secret text not null default ''
);

insert into public.tick_config (id, function_url, secret)
values ('default', '', '')
on conflict (id) do nothing;

alter table public.tick_config enable row level security;
revoke all on table public.tick_config from anon, authenticated, public;

do $$
begin
  perform cron.unschedule('talos-tick');
exception
  when others then
    null;
end $$;

select cron.schedule(
  'talos-tick',
  '*/5 * * * *',
  $job$
  select net.http_post(
    url := cfg.function_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'X-Talos-Tick', cfg.secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  )
  from public.tick_config cfg
  where cfg.id = 'default' and cfg.function_url <> '';
  $job$
);
