-- Run in the Supabase SQL editor for the project used by Portfolio Pro.
-- Messenger identity and pairing data are server-only; browser roles get no access.
create table if not exists public.messenger_pairing_codes (
  code_hash text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

-- Discard stale codes if an older migration accidentally created more than one per user.
delete from public.messenger_pairing_codes older
using public.messenger_pairing_codes newer
where older.user_id = newer.user_id
  and (older.created_at, older.code_hash) < (newer.created_at, newer.code_hash);

drop index if exists public.messenger_pairing_codes_user_idx;
create unique index if not exists messenger_pairing_codes_user_uidx
  on public.messenger_pairing_codes(user_id);

create table if not exists public.messenger_links (
  user_id uuid primary key references auth.users(id) on delete cascade,
  psid text not null unique,
  page_id text not null,
  enabled boolean not null default true,
  last_inbound_at timestamptz not null,
  linked_at timestamptz not null default now()
);

alter table public.messenger_pairing_codes enable row level security;
alter table public.messenger_links enable row level security;
revoke all on public.messenger_pairing_codes from anon, authenticated;
revoke all on public.messenger_links from anon, authenticated;

create or replace function public.consume_messenger_pairing_code(
  p_code_hash text, p_psid text, p_page_id text
) returns text language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  pairing public.messenger_pairing_codes%rowtype;
begin
  select * into pairing from public.messenger_pairing_codes
    where code_hash = p_code_hash and used_at is null and expires_at > now()
    for update;
  if not found then return 'invalid'; end if;
  begin
    insert into public.messenger_links (user_id, psid, page_id, enabled, last_inbound_at)
      values (pairing.user_id, p_psid, p_page_id, true, now())
      on conflict (user_id) do update set
        psid = excluded.psid, page_id = excluded.page_id,
        enabled = true, last_inbound_at = excluded.last_inbound_at,
        linked_at = now();
  exception when unique_violation then
    return 'already_linked';
  end;
  update public.messenger_pairing_codes set used_at = now() where code_hash = p_code_hash;
  return 'linked';
end;
$$;

revoke all on function public.consume_messenger_pairing_code(text, text, text) from public, anon, authenticated;
grant execute on function public.consume_messenger_pairing_code(text, text, text) to service_role;

create or replace function public.unlink_messenger_user(p_user_id uuid)
returns void language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  delete from public.messenger_pairing_codes where user_id = p_user_id;
  delete from public.messenger_links where user_id = p_user_id;
end;
$$;

revoke all on function public.unlink_messenger_user(uuid) from public, anon, authenticated;
grant execute on function public.unlink_messenger_user(uuid) to service_role;
