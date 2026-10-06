-- OPTIONAL: run the notification job every 10 minutes from Supabase.
-- Vercel's Hobby plan only runs cron jobs once a day (vercel.json runs it at 01:00 UTC = 08:00 Bangkok),
-- and the job also runs whenever a linked user messages the Page. Use this for more timely alerts.
--
-- Step 1 (run once, by itself, in the SQL editor; never commit the value):
--   select vault.create_secret('<the same value as CRON_SECRET in Vercel>', 'portfolio_notify_cron_secret');
-- Step 2: run the rest of this file. Safe to run again (it replaces the schedule).

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule(jobid) from cron.job where jobname = 'portfolio-notify';

select cron.schedule(
  'portfolio-notify',
  '*/10 * * * *',
  $$
  select net.http_get(
    url := 'https://portfolio-app-nine-pi.vercel.app/api/notify/run',
    headers := jsonb_build_object(
      'Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'portfolio_notify_cron_secret')
    ),
    timeout_milliseconds := 55000
  );
  $$
);
