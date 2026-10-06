ั-- Portfolio Pro: Messenger notifications (settings, watchlist mirror, price rules, outbox).
-- Run in the Supabase SQL editor after supabase/messenger.sql. Safe to run more than once.
-- All tables are server-only: the API reads/writes them with the service role after checking the
-- signed-in user, so browser roles get no direct access.

create table if not exists public.notification_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default false,
  activated_at timestamptz,
  timezone text not null default 'Asia/Bangkok',
  daily_max smallint not null default 10,
  quiet_enabled boolean not null default true,
  quiet_start smallint not null default 1320,
  quiet_end smallint not null default 420,
  digest_hour smallint not null default 8,
  watch_news text not null default 'instant',
  holding_news text not null default 'instant',
  econ_news text not null default 'digest',
  econ_calendar text not null default 'digest',
  price_alerts text not null default 'instant',
  news_cooldown_min smallint not null default 60,
  window_reminder boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.notification_settings drop constraint if exists notification_settings_values_chk;
alter table public.notification_settings add constraint notification_settings_values_chk check (
  daily_max between 1 and 50
  and quiet_start between 0 and 1439 and quiet_end between 0 and 1439
  and digest_hour between 0 and 23
  and news_cooldown_min between 0 and 1440
  and watch_news in ('off', 'instant', 'digest')
  and holding_news in ('off', 'instant', 'digest')
  and econ_news in ('off', 'instant', 'digest')
  and econ_calendar in ('off', 'instant', 'digest')
  and price_alerts in ('off', 'instant')
  and char_length(timezone) between 1 and 64
);

-- Server copy of the browser watchlist, so news can be matched while the site is closed.
create table if not exists public.notification_watchlist (
  user_id uuid not null references auth.users(id) on delete cascade,
  symbol text not null,
  name text not null default '',
  added_at timestamptz not null default now(),
  primary key (user_id, symbol)
);
alter table public.notification_watchlist drop constraint if exists notification_watchlist_symbol_chk;
alter table public.notification_watchlist add constraint notification_watchlist_symbol_chk
  check (symbol ~ '^[A-Z0-9^][A-Z0-9.=^-]{0,19}$' and char_length(name) <= 120);

create table if not exists public.price_alert_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  symbol text not null,
  direction text not null,
  target numeric(20, 6) not null,
  rearm_pct numeric(6, 3) not null default 1,
  active boolean not null default true,
  state text not null default 'armed',
  trigger_count integer not null default 0,
  last_price numeric(20, 6),
  last_checked_at timestamptz,
  last_triggered_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.price_alert_rules drop constraint if exists price_alert_rules_values_chk;
alter table public.price_alert_rules add constraint price_alert_rules_values_chk check (
  symbol ~ '^[A-Z0-9^][A-Z0-9.=^-]{0,19}$'
  and direction in ('above', 'below')
  and target > 0
  and rearm_pct between 0 and 50
  and state in ('armed', 'triggered')
);
create unique index if not exists price_alert_rules_unique_uidx
  on public.price_alert_rules(user_id, symbol, direction, target);
create index if not exists price_alert_rules_active_idx
  on public.price_alert_rules(user_id) where active;

-- One row per message candidate. unique(user_id, dedupe_key) makes every producer idempotent:
-- repeated polling, overlapping jobs and retries can never create a second copy of an event.
create table if not exists public.notification_outbox (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null,
  dedupe_key text not null,
  title text not null,
  body text not null,
  url text,
  symbols text[] not null default '{}',
  event_at timestamptz,
  status text not null default 'queued',
  reason text,
  attempts smallint not null default 0,
  next_attempt_at timestamptz not null default now(),
  expires_at timestamptz,
  local_day text,
  digest_id bigint,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.notification_outbox drop constraint if exists notification_outbox_values_chk;
alter table public.notification_outbox add constraint notification_outbox_values_chk check (
  category in ('watch_news', 'holding_news', 'econ_news', 'econ_calendar', 'price', 'digest', 'system')
  and status in ('queued', 'digest', 'held', 'sending', 'sent', 'suppressed', 'failed', 'digested')
  and char_length(dedupe_key) <= 200 and char_length(title) <= 300 and char_length(body) <= 2000
);
create unique index if not exists notification_outbox_dedupe_uidx
  on public.notification_outbox(user_id, dedupe_key);
create index if not exists notification_outbox_pending_idx
  on public.notification_outbox(user_id, status, next_attempt_at)
  where status in ('queued', 'digest', 'held', 'sending');
create index if not exists notification_outbox_day_idx
  on public.notification_outbox(user_id, local_day) where status in ('sent', 'sending');
create index if not exists notification_outbox_recent_idx
  on public.notification_outbox(user_id, created_at desc);

create table if not exists public.notification_job_runs (
  id bigserial primary key,
  trigger text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  ok boolean,
  stats jsonb not null default '{}'::jsonb,
  error text
);
create index if not exists notification_job_runs_recent_idx on public.notification_job_runs(started_at desc);

create table if not exists public.notification_job_lock (
  name text primary key,
  holder text not null,
  locked_until timestamptz not null
);

alter table public.notification_settings enable row level security;
alter table public.notification_watchlist enable row level security;
alter table public.price_alert_rules enable row level security;
alter table public.notification_outbox enable row level security;
alter table public.notification_job_runs enable row level security;
alter table public.notification_job_lock enable row level security;
revoke all on public.notification_settings, public.notification_watchlist, public.price_alert_rules,
  public.notification_outbox, public.notification_job_runs, public.notification_job_lock
  from anon, authenticated;
revoke all on sequence public.notification_outbox_id_seq, public.notification_job_runs_id_seq
  from anon, authenticated;

-- Lease lock so overlapping cron / webhook invocations do not run the same job at once.
create or replace function public.acquire_notification_lock(p_name text, p_holder text, p_seconds integer)
returns boolean language plpgsql security definer
set search_path = public, pg_temp as $$
declare got text;
begin
  insert into public.notification_job_lock as l (name, holder, locked_until)
    values (p_name, p_holder, now() + make_interval(secs => p_seconds))
    on conflict (name) do update
      set holder = excluded.holder, locked_until = excluded.locked_until
      where l.locked_until < now()
    returning holder into got;
  return got = p_holder;
end;
$$;

create or replace function public.release_notification_lock(p_name text, p_holder text)
returns void language sql security definer
set search_path = public, pg_temp as $$
  delete from public.notification_job_lock where name = p_name and holder = p_holder;
$$;

-- Moves one outbox row to 'sending' only if it is still pending and the user's daily cap
-- (counted per local day in the user's timezone) has room. A per-user advisory lock serialises
-- concurrent jobs, so two invocations can never both take the last slot.
create or replace function public.claim_notification_send(
  p_id bigint, p_user_id uuid, p_local_day text, p_daily_max integer
) returns text language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  r public.notification_outbox%rowtype;
  used integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('notify:' || p_user_id::text, 0));
  select * into r from public.notification_outbox where id = p_id and user_id = p_user_id for update;
  if not found or r.status not in ('queued', 'held', 'digest') or r.next_attempt_at > now() then
    return 'gone';
  end if;
  if r.category <> 'system' then
    select count(*) into used from public.notification_outbox
      where user_id = p_user_id and local_day = p_local_day
        and status in ('sent', 'sending') and category <> 'system';
    if used >= p_daily_max then
      update public.notification_outbox
        set status = 'suppressed', reason = 'daily_limit', updated_at = now()
        where id = p_id;
      return 'limit';
    end if;
  end if;
  update public.notification_outbox
    set status = 'sending', local_day = p_local_day, attempts = attempts + 1, updated_at = now()
    where id = p_id;
  return 'claimed';
end;
$$;

revoke all on function public.acquire_notification_lock(text, text, integer) from public, anon, authenticated;
revoke all on function public.release_notification_lock(text, text) from public, anon, authenticated;
revoke all on function public.claim_notification_send(bigint, uuid, text, integer) from public, anon, authenticated;
grant execute on function public.acquire_notification_lock(text, text, integer) to service_role;
grant execute on function public.release_notification_lock(text, text) to service_role;
grant execute on function public.claim_notification_send(bigint, uuid, text, integer) to service_role;
