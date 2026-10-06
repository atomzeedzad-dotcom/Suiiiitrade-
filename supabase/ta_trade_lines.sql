-- PROPOSAL ONLY — not executed against Supabase.
-- Store descriptive line snapshots separately from user trade instructions.
-- The payload must never be interpreted as an order; measured fields remain nullable
-- until a versioned, permission-cleared evaluation is available.

create table if not exists public.ta_trade_line_snapshots (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    symbol text not null,
    market text not null check (market in ('US', 'SET', 'OTHER')),
    timeframe text not null default '1d',
    as_of timestamptz not null,
    detector_version text not null,
    source_manifest_hash text,
    lines jsonb not null default '[]'::jsonb,
    plans jsonb not null default '[]'::jsonb,
    caveat text not null default 'ผลย้อนหลัง ไม่รับประกันอนาคต',
    created_at timestamptz not null default now(),
    unique (user_id, symbol, timeframe, as_of, detector_version)
);

create index if not exists ta_trade_line_snapshots_user_asof_idx
    on public.ta_trade_line_snapshots (user_id, as_of desc);
create index if not exists ta_trade_line_snapshots_symbol_asof_idx
    on public.ta_trade_line_snapshots (symbol, timeframe, as_of desc);

alter table public.ta_trade_line_snapshots enable row level security;

create policy "users read own trade line snapshots"
    on public.ta_trade_line_snapshots for select
    using (auth.uid() = user_id);

create policy "users insert own trade line snapshots"
    on public.ta_trade_line_snapshots for insert
    with check (auth.uid() = user_id);

create policy "users delete own trade line snapshots"
    on public.ta_trade_line_snapshots for delete
    using (auth.uid() = user_id);

-- No public/anonymous policy is proposed. UPDATE is intentionally absent because
-- snapshots should be immutable; a new detector run creates a new as_of/version row.
