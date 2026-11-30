create table if not exists public.mm_coin_transfers (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null,
  sender_user_id uuid not null references auth.users(id) on delete restrict,
  recipient_user_id uuid not null references auth.users(id) on delete restrict,
  sender_player_id text not null,
  recipient_player_id text not null,
  sender_display_name text not null,
  recipient_display_name text not null,
  amount bigint not null check (amount > 0 and amount <= 1000000),
  tax_amount bigint not null check (tax_amount = ceil(amount::numeric * 0.10)::bigint),
  total_debited bigint not null check (total_debited = amount + tax_amount),
  created_at timestamptz not null default clock_timestamp(),
  constraint mm_coin_transfers_distinct_players check (sender_user_id <> recipient_user_id),
  constraint mm_coin_transfers_sender_request_unique unique (sender_user_id, request_id)
);

create index if not exists mm_coin_transfers_sender_created_idx
  on public.mm_coin_transfers (sender_user_id, created_at desc);
create index if not exists mm_coin_transfers_recipient_created_idx
  on public.mm_coin_transfers (recipient_user_id, created_at desc);

alter table public.mm_coin_transfers enable row level security;
revoke all on table public.mm_coin_transfers from anon, authenticated;
grant select on table public.mm_coin_transfers to authenticated;
drop policy if exists "Players can read their own coin transfers" on public.mm_coin_transfers;
create policy "Players can read their own coin transfers"
  on public.mm_coin_transfers for select to authenticated
  using ((select auth.uid()) = sender_user_id or (select auth.uid()) = recipient_user_id);

create or replace function mm_private.get_transfer_recipients_internal()
returns table(player_id text, display_name text, character_id text)
language sql
stable
security definer
set search_path = ''
as $$
  select wp.player_id, wp.display_name, wp.character_id
  from public.world_players wp
  where wp.room_id = 'mm-world-main'
    and wp.user_id <> auth.uid()
    and wp.last_seen_at >= pg_catalog.clock_timestamp() - interval '20 seconds'
  order by wp.display_name, wp.player_id
  limit 100;
$$;

create or replace function mm_private.find_transfer_recipient_internal(p_player_id text)
returns table(player_id text, display_name text, character_id text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_clean text := pg_catalog.regexp_replace(pg_catalog.upper(pg_catalog.btrim(coalesce(p_player_id, ''))), '[^A-Z0-9]', '', 'g');
  v_digits text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;
  if left(v_clean, 2) <> 'MM' then
    return;
  end if;
  v_digits := pg_catalog.ltrim(pg_catalog.regexp_replace(v_clean, '[^0-9]', '', 'g'), '0');
  if v_digits = '' or pg_catalog.length(v_digits) > 10 then
    return;
  end if;
  return query
    select wp.player_id, wp.display_name, wp.character_id
    from public.world_players wp
    where wp.room_id = 'mm-world-main'
      and pg_catalog.ltrim(pg_catalog.regexp_replace(wp.player_id, '[^0-9]', '', 'g'), '0') = v_digits
    limit 1;
end;
$$;

create or replace function mm_private.transfer_coins_internal(
  p_recipient_player_id text,
  p_amount bigint,
  p_request_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sender uuid := auth.uid();
  v_recipient uuid;
  v_sender_player_id text;
  v_recipient_player_id text;
  v_sender_name text;
  v_recipient_name text;
  v_clean text := pg_catalog.regexp_replace(pg_catalog.upper(pg_catalog.btrim(coalesce(p_recipient_player_id, ''))), '[^A-Z0-9]', '', 'g');
  v_digits text;
  v_tax bigint;
  v_total bigint;
  v_sender_balance bigint;
  v_recipient_balance bigint;
  v_last_transfer timestamptz;
  v_existing public.mm_coin_transfers%rowtype;
  v_transfer_id uuid;
begin
  if v_sender is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;
  if p_request_id is null then
    raise exception 'Invalid transfer request.' using errcode = '22023';
  end if;
  if p_amount is null or p_amount < 1 or p_amount > 1000000 then
    raise exception 'Enter a valid amount between 1 and 1000000 coins.' using errcode = '22023';
  end if;
  if left(v_clean, 2) <> 'MM' then
    raise exception 'Invalid player ID.' using errcode = '22023';
  end if;
  v_digits := pg_catalog.ltrim(pg_catalog.regexp_replace(v_clean, '[^0-9]', '', 'g'), '0');
  if v_digits = '' or pg_catalog.length(v_digits) > 10 then
    raise exception 'Invalid player ID.' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_sender::text, 0));

  select wp.player_id, wp.display_name
    into v_sender_player_id, v_sender_name
    from public.world_players wp
   where wp.user_id = v_sender and wp.room_id = 'mm-world-main'
   for share;
  if not found then
    raise exception 'Your player profile is not ready.' using errcode = 'P0002';
  end if;

  select wp.user_id, wp.player_id, wp.display_name
    into v_recipient, v_recipient_player_id, v_recipient_name
    from public.world_players wp
   where wp.room_id = 'mm-world-main'
     and pg_catalog.ltrim(pg_catalog.regexp_replace(wp.player_id, '[^0-9]', '', 'g'), '0') = v_digits
   limit 1
   for share;
  if not found then
    raise exception 'Player ID was not found.' using errcode = 'P0002';
  end if;
  if v_recipient = v_sender then
    raise exception 'You cannot transfer coins to yourself.' using errcode = '22023';
  end if;

  insert into public.mm_wallets(user_id, balance)
  values (v_sender, 0), (v_recipient, 0)
  on conflict (user_id) do nothing;

  perform 1
    from public.mm_wallets
   where user_id in (v_sender, v_recipient)
   order by user_id
   for update;

  select balance into v_sender_balance
    from public.mm_wallets where user_id = v_sender;
  select balance into v_recipient_balance
    from public.mm_wallets where user_id = v_recipient;

  select * into v_existing
    from public.mm_coin_transfers
   where sender_user_id = v_sender and request_id = p_request_id;
  if found then
    if v_existing.recipient_user_id <> v_recipient or v_existing.amount <> p_amount then
      raise exception 'This request ID was already used for a different transfer.' using errcode = '22023';
    end if;
    return pg_catalog.jsonb_build_object(
      'success', true, 'duplicate', true, 'transfer_id', v_existing.id,
      'amount', v_existing.amount, 'tax', v_existing.tax_amount,
      'total_debited', v_existing.total_debited,
      'balance', v_sender_balance,
      'recipient_player_id', v_existing.recipient_player_id,
      'recipient_display_name', v_existing.recipient_display_name
    );
  end if;

  select created_at into v_last_transfer
    from public.mm_coin_transfers
   where sender_user_id = v_sender
   order by created_at desc
   limit 1;
  if v_last_transfer is not null
     and pg_catalog.clock_timestamp() - v_last_transfer < interval '1 second' then
    raise exception 'Please wait before making another transfer.' using errcode = '22023';
  end if;

  v_tax := ceil(p_amount::numeric * 0.10)::bigint;
  v_total := p_amount + v_tax;
  if v_sender_balance < v_total then
    raise exception 'Not enough coins. Include the 10 percent transfer tax.' using errcode = '22023';
  end if;
  if v_recipient_balance > 9000000000000000000 - p_amount then
    raise exception 'Recipient wallet limit reached.' using errcode = '22023';
  end if;

  update public.mm_wallets
     set balance = balance - v_total, updated_at = pg_catalog.clock_timestamp()
   where user_id = v_sender and balance >= v_total;
  if not found then
    raise exception 'Not enough coins. Include the 10 percent transfer tax.' using errcode = '22023';
  end if;

  update public.mm_wallets
     set balance = balance + p_amount, updated_at = pg_catalog.clock_timestamp()
   where user_id = v_recipient;

  insert into public.mm_coin_transfers(
    request_id, sender_user_id, recipient_user_id,
    sender_player_id, recipient_player_id,
    sender_display_name, recipient_display_name,
    amount, tax_amount, total_debited
  ) values (
    p_request_id, v_sender, v_recipient,
    v_sender_player_id, v_recipient_player_id,
    v_sender_name, v_recipient_name,
    p_amount, v_tax, v_total
  ) returning id into v_transfer_id;

  select balance into v_sender_balance
    from public.mm_wallets where user_id = v_sender;

  return pg_catalog.jsonb_build_object(
    'success', true, 'duplicate', false, 'transfer_id', v_transfer_id,
    'amount', p_amount, 'tax', v_tax, 'total_debited', v_total,
    'balance', v_sender_balance,
    'recipient_player_id', v_recipient_player_id,
    'recipient_display_name', v_recipient_name
  );
end;
$$;

create or replace function public.mm_get_transfer_recipients()
returns table(player_id text, display_name text, character_id text)
language sql
stable
security invoker
set search_path = ''
as $$ select * from mm_private.get_transfer_recipients_internal(); $$;

create or replace function public.mm_find_transfer_recipient(p_player_id text)
returns table(player_id text, display_name text, character_id text)
language sql
stable
security invoker
set search_path = ''
as $$ select * from mm_private.find_transfer_recipient_internal(p_player_id); $$;

create or replace function public.mm_transfer_coins(
  p_recipient_player_id text,
  p_amount bigint,
  p_request_id uuid
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$ select mm_private.transfer_coins_internal(p_recipient_player_id, p_amount, p_request_id); $$;

revoke all on function public.mm_get_transfer_recipients() from public, anon;
revoke all on function public.mm_find_transfer_recipient(text) from public, anon;
revoke all on function public.mm_transfer_coins(text, bigint, uuid) from public, anon;
grant execute on function public.mm_get_transfer_recipients() to authenticated;
grant execute on function public.mm_find_transfer_recipient(text) to authenticated;
grant execute on function public.mm_transfer_coins(text, bigint, uuid) to authenticated;

revoke all on function mm_private.get_transfer_recipients_internal() from public, anon;
revoke all on function mm_private.find_transfer_recipient_internal(text) from public, anon;
revoke all on function mm_private.transfer_coins_internal(text, bigint, uuid) from public, anon;
grant execute on function mm_private.get_transfer_recipients_internal() to authenticated;
grant execute on function mm_private.find_transfer_recipient_internal(text) to authenticated;
grant execute on function mm_private.transfer_coins_internal(text, bigint, uuid) to authenticated;
