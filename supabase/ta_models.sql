-- PROPOSAL ONLY. This file was not executed and must not be applied to production.
-- Local forward predictions remain in ignored data/ta/forward/*.jsonl. The cached
-- Yahoo-derived source license is unresolved, so do not upload those predictions,
-- OHLC, labels, analog windows, or derived per-symbol scores to Supabase yet.

create table if not exists public.ta_model_freezes (
    freeze_hash text primary key check (length(freeze_hash) = 64),
    study_id text not null,
    data_cutoff date not null,
    code_hash text not null check (length(code_hash) = 64),
    config_hash text not null check (length(config_hash) = 64),
    data_hash text not null check (length(data_hash) = 64),
    model_hash text not null check (length(model_hash) = 64),
    universe_hash text not null check (length(universe_hash) = 64),
    policy jsonb not null,
    retrospective_gate jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now()
);

alter table public.ta_model_freezes enable row level security;
revoke all on public.ta_model_freezes from anon, authenticated;
comment on table public.ta_model_freezes is 'Proposal for non-price freeze metadata only. Do not deploy until review.';

-- If data rights and retention are approved later, a separate proposal should
-- specify purpose, permitted users, retention, deletion, and whether derived scores
-- count as provider data. No prediction or outcome table is defined here.
