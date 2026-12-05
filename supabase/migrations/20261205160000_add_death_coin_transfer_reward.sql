CREATE OR REPLACE FUNCTION mm_private.attack_player_internal(p_target_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_attacker record;
  v_target record;
  v_attacker_state mm_private.player_survival%rowtype;
  v_target_state mm_private.player_survival%rowtype;
  v_damage smallint := 10;
  v_target_health smallint;
  v_target_respawn timestamptz;
  v_target_coins bigint := 0;
  v_coin_loss bigint := 0;
  v_attacker_balance bigint := 0;
begin
  if v_uid is null then raise exception 'Authentication required.' using errcode = '42501'; end if;
  if p_target_user_id is null or p_target_user_id = v_uid then raise exception 'Choose another player.' using errcode = '22023'; end if;

  perform wp.user_id from public.world_players wp
   where wp.user_id in (v_uid, p_target_user_id) and wp.room_id = 'mm-world-main'
   order by wp.user_id for update;

  select wp.x,wp.y,wp.character_id,wp.display_name,wp.last_seen_at into v_attacker
    from public.world_players wp where wp.user_id=v_uid and wp.room_id='mm-world-main';
  if not found or v_attacker.last_seen_at < v_now-interval '30 seconds' then raise exception 'Your player session is not active.' using errcode='P0002'; end if;

  select wp.x,wp.y,wp.character_id,wp.display_name,wp.last_seen_at into v_target
    from public.world_players wp where wp.user_id=p_target_user_id and wp.room_id='mm-world-main';
  if not found or v_target.last_seen_at < v_now-interval '30 seconds' then raise exception 'That player is no longer nearby.' using errcode='P0002'; end if;

  if sqrt(pg_catalog.power(v_attacker.x-2500,2)+pg_catalog.power(v_attacker.y-2500,2))<=190
     or sqrt(pg_catalog.power(v_target.x-2500,2)+pg_catalog.power(v_target.y-2500,2))<=190
     or sqrt(pg_catalog.power(v_attacker.x-3470.833333,2)+pg_catalog.power(v_attacker.y-3383.333333,2))<=180
     or sqrt(pg_catalog.power(v_target.x-3470.833333,2)+pg_catalog.power(v_target.y-3383.333333,2))<=180 then
    raise exception 'Combat is disabled in safe zones.' using errcode='22023';
  end if;
  if sqrt(pg_catalog.power(v_attacker.x-v_target.x,2)+pg_catalog.power(v_attacker.y-v_target.y,2))>120 then raise exception 'Move closer to that player.' using errcode='22023'; end if;

  perform mm_private.ensure_survival_internal(v_uid);
  perform mm_private.ensure_survival_internal(p_target_user_id);
  perform ps.user_id from mm_private.player_survival ps
   where ps.user_id in (v_uid,p_target_user_id) order by ps.user_id for update;
  select * into v_attacker_state from mm_private.player_survival where user_id=v_uid;
  select * into v_target_state from mm_private.player_survival where user_id=p_target_user_id;

  if v_attacker_state.health=0 then raise exception 'You must respawn before attacking.' using errcode='22023'; end if;
  if v_target_state.health=0 then raise exception 'That player is waiting to respawn.' using errcode='22023'; end if;
  if v_attacker_state.last_attack_at is not null and v_now-v_attacker_state.last_attack_at<interval '1.2 seconds' then raise exception 'Wait before attacking again.' using errcode='22023'; end if;

  v_target_health:=greatest(0,v_target_state.health-v_damage);
  v_target_respawn:=case when v_target_health=0 then v_now+interval '8 seconds' else null end;

  update mm_private.player_survival set health=v_attacker_state.health,respawn_at=v_attacker_state.respawn_at,last_attack_at=v_now,updated_at=v_now where user_id=v_uid;
  update mm_private.player_survival set health=v_target_health,respawn_at=v_target_respawn,updated_at=v_now where user_id=p_target_user_id and user_id<>v_uid;

  insert into public.mm_wallets(user_id,balance) values(v_uid,0) on conflict(user_id) do nothing;
  if v_target_health=0 then
    insert into public.mm_wallets(user_id,balance) values(v_uid,0),(p_target_user_id,0) on conflict(user_id) do nothing;
    perform w.user_id from public.mm_wallets w where w.user_id in(v_uid,p_target_user_id) order by w.user_id for update;
    select w.balance into v_target_coins from public.mm_wallets w where w.user_id=p_target_user_id;
    v_coin_loss:=least(50::bigint,greatest(0::bigint,coalesce(v_target_coins,0)));
    if v_coin_loss>0 then
      update public.mm_wallets set balance=balance-v_coin_loss,updated_at=v_now where user_id=p_target_user_id and balance>=v_coin_loss;
      update public.mm_wallets set balance=balance+v_coin_loss,updated_at=v_now where user_id=v_uid;
    end if;
  end if;

  select w.balance into v_attacker_balance from public.mm_wallets w where w.user_id=v_uid;
  return pg_catalog.jsonb_build_object('success',true,'damage',v_damage,'attacker_health',v_attacker_state.health,
    'target_display_name',v_target.display_name,'target_health',v_target_health,'target_max_health',v_target_state.max_health,
    'target_dead',v_target_health=0,'coin_loss',v_coin_loss,'attacker_balance',coalesce(v_attacker_balance,0));
end;
$function$


revoke all on function mm_private.attack_player_internal(uuid) from public, anon;
grant execute on function mm_private.attack_player_internal(uuid) to authenticated;
