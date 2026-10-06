-- Proposal only. Do not run against production without an explicit deployment/migration request.
-- Daily history is market data; browser clients receive no table privileges.
create table if not exists public.ta_daily_bars (
  symbol text not null check (symbol ~ '^[A-Z0-9^][A-Z0-9.=^-]{0,19}$'),
  date date not null,
  open numeric(20, 8) not null check (open > 0),
  high numeric(20, 8) not null check (high > 0),
  low numeric(20, 8) not null check (low > 0),
  close numeric(20, 8) not null check (close > 0),
  adj_close numeric(20, 8) check (adj_close is null or adj_close > 0),
  volume bigint check (volume is null or volume >= 0),
  primary key (symbol, date),
  check (high >= low and open between low and high and close between low and high)
);

alter table public.ta_daily_bars enable row level security;
revoke all on table public.ta_daily_bars from anon, authenticated;
grant all on table public.ta_daily_bars to service_role;

-- Incremental nightly design proposal (not executed):
-- 1. One pg_cron job/day schedules one pg_net POST to a protected Vercel endpoint after US and SET sessions.
--    Vercel Hobby cron is daily-only and may start within the scheduled hour; do not assume minute precision.
-- 2. The endpoint verifies a rotating server-side secret and requests only bars newer than max(date), with a
--    small correction overlap. Process all priority portfolio/watchlist symbols first, then a bounded rotating
--    batch (suggested starting size 40) from the broad TA universe. That batch size implies up to 7 daily runs
--    for 272 symbols; the cursor keeps backlog visible instead of pretending every symbol refreshed nightly.
-- 3. Configure a conservative handler maxDuration supported by the deployed Hobby function, concurrency 2,
--    and a per-run time budget. On budget exhaustion, save the last completed symbol and resume next night.
--    Function duration limits depend on Fluid Compute/configuration and must be checked in Vercel project settings.
-- 4. Validate rows and upsert (symbol,date); invalid rows are quarantined/reported, never repaired silently.
-- 5. A cursor/checkpoint table records last successful date, checksum, oldest pending symbol, and errors;
--    retries use idempotent upsert so a repeated nightly batch cannot duplicate rows.
-- 6. pg_net response rows are monitored; failed runs leave the last completed-symbol checkpoint unchanged.
--    Store Yahoo credentials only in server env; never return the credentials or raw bar payload to the browser.
-- Official references: https://vercel.com/docs/cron-jobs/usage-and-pricing,
-- https://vercel.com/docs/functions/limitations, https://supabase.com/docs/guides/functions/schedule-functions
