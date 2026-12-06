-- Permanent account-bound purchase for the Stickwar Funk background track.
create table if not exists mm_private.player_music_unlocks (
  user_id uuid not null references auth.users(id) on delete cascade,
  track_id text not null check (track_id = 'stickwar-funk'),
  purchased_at timestamptz not null default pg_catalog.clock_timestamp(),
  primary key (user_id, track_id)
);
alter table mm_private.player_music_unlocks enable row level security;
revoke all on table mm_private.player_music_unlocks from public, anon, authenticated;

create or replace function mm_private.get_music_unlocks_internal()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid := auth.uid(); v_tracks jsonb;
begin
  if v_uid is null then raise exception 'Authentication required.' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(track_id order by track_id), '[]'::jsonb) into v_tracks
  from mm_private.player_music_unlocks where user_id = v_uid;
  return jsonb_build_object('owned_tracks', v_tracks);
end;
$$;

create or replace function mm_private.buy_music_track_internal(p_track_id text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid := auth.uid(); v_balance bigint; v_price constant bigint := 30;
begin
  if v_uid is null then raise exception 'Authentication required.' using errcode = '42501'; end if;
  if p_track_id is distinct from 'stickwar-funk' then raise exception 'Unknown music track.' using errcode = '22023'; end if;
  if not exists (select 1 from public.world_players where user_id=v_uid and room_id='mm-world-main' and last_seen_at>pg_catalog.clock_timestamp()-interval '90 seconds') then
    raise exception 'Enter the main world before buying music.' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_uid::text,0));
  if exists(select 1 from mm_private.player_music_unlocks where user_id=v_uid and track_id=p_track_id) then
    select balance into v_balance from public.mm_wallets where user_id=v_uid;
    return pg_catalog.jsonb_build_object('success',true,'already_owned',true,'track_id',p_track_id,'price',0,'balance',coalesce(v_balance,0));
  end if;
  select balance into v_balance from public.mm_wallets where user_id=v_uid for update;
  if not found then raise exception 'Wallet not found.' using errcode = 'P0002'; end if;
  if v_balance<v_price then raise exception 'Not enough coins. This music costs 30 coins.' using errcode = '22023'; end if;
  update public.mm_wallets set balance=balance-v_price,updated_at=pg_catalog.clock_timestamp() where user_id=v_uid and balance>=v_price;
  if not found then raise exception 'Not enough coins. This music costs 30 coins.' using errcode = '22023'; end if;
  insert into mm_private.player_music_unlocks(user_id,track_id) values(v_uid,p_track_id) on conflict(user_id,track_id) do nothing;
  select balance into v_balance from public.mm_wallets where user_id=v_uid;
  return pg_catalog.jsonb_build_object('success',true,'already_owned',false,'track_id',p_track_id,'price',v_price,'balance',v_balance);
end;
$$;

create or replace function public.mm_get_music_unlocks()
returns jsonb language sql security invoker set search_path = ''
as $$ select mm_private.get_music_unlocks_internal(); $$;
create or replace function public.mm_buy_music_track(p_track_id text)
returns jsonb language sql security invoker set search_path = ''
as $$ select mm_private.buy_music_track_internal(p_track_id); $$;

revoke all on function mm_private.get_music_unlocks_internal() from public,anon;
revoke all on function mm_private.buy_music_track_internal(text) from public,anon;
revoke all on function public.mm_get_music_unlocks() from public,anon;
revoke all on function public.mm_buy_music_track(text) from public,anon;
grant execute on function mm_private.get_music_unlocks_internal() to authenticated;
grant execute on function mm_private.buy_music_track_internal(text) to authenticated;
grant execute on function public.mm_get_music_unlocks() to authenticated;
grant execute on function public.mm_buy_music_track(text) to authenticated;
