-- Preserve hunger while the player is away; hunger drains only during an active game session.
-- A stale world_players heartbeat means the player was disconnected/backgrounded.
create or replace function mm_private.get_survival_internal()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_state mm_private.player_survival%rowtype;
  v_last_seen timestamptz;
  v_session_was_stale boolean := false;
  v_hunger_elapsed integer;
  v_hunger_loss integer;
  v_regen_elapsed integer;
  v_regen_points integer;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  perform mm_private.ensure_survival_internal(v_uid);
  select * into v_state
    from mm_private.player_survival
   where user_id = v_uid
   for update;

  -- Read the previous heartbeat before refreshing it. A stale heartbeat marks
  -- time spent outside the game, which must not reduce the saved hunger value.
  select wp.last_seen_at
    into v_last_seen
    from public.world_players wp
   where wp.user_id = v_uid and wp.room_id = 'mm-world-main'
   for update;

  v_session_was_stale := v_last_seen is null
    or v_last_seen < v_now - interval '30 seconds';

  update public.world_players
     set last_seen_at = v_now
   where user_id = v_uid and room_id = 'mm-world-main';

  if v_state.health = 0 and v_state.respawn_at is not null and v_state.respawn_at <= v_now then
    perform pg_catalog.set_config('mm.allow_position_update', 'on', true);
    update public.world_players
       set x = 2500, y = 2500, position_updated_at = v_now
     where user_id = v_uid and room_id = 'mm-world-main';
    perform pg_catalog.set_config('mm.allow_position_update', 'off', true);

    update mm_private.player_survival
       set health = max_health,
           hunger = 100,
           respawn_at = null,
           last_hunger_at = v_now,
           last_regen_at = v_now,
           updated_at = v_now
     where user_id = v_uid;
  elsif v_state.health > 0 then
    if v_session_was_stale then
      -- Re-entering after a disconnect resumes the exact saved hunger value.
      update mm_private.player_survival
         set last_hunger_at = v_now,
             last_regen_at = v_now,
             updated_at = v_now
       where user_id = v_uid;
    else
      v_hunger_elapsed := greatest(0, floor(extract(epoch from (v_now - v_state.last_hunger_at)))::integer);
      v_hunger_loss := floor(v_hunger_elapsed / 60.0)::integer;

      if v_hunger_loss > 0 then
        update mm_private.player_survival
           set hunger = greatest(0, hunger - v_hunger_loss),
               last_hunger_at = v_now,
               updated_at = v_now
         where user_id = v_uid;
      end if;

      select * into v_state
        from mm_private.player_survival
       where user_id = v_uid;

      if v_state.hunger >= 80 and v_state.health < v_state.max_health then
        v_regen_elapsed := least(15, greatest(0, floor(extract(epoch from (v_now - v_state.last_regen_at)))::integer));
        v_regen_points := floor(v_regen_elapsed / 5.0)::integer;
        if v_regen_points > 0 then
          update mm_private.player_survival
             set health = least(max_health, health + v_regen_points),
                 last_regen_at = v_now,
                 updated_at = v_now
           where user_id = v_uid;
        end if;
      elsif v_state.hunger < 80 then
        update mm_private.player_survival
           set last_regen_at = v_now
         where user_id = v_uid;
      end if;
    end if;
  end if;

  select * into v_state
    from mm_private.player_survival
   where user_id = v_uid;

  return pg_catalog.jsonb_build_object(
    'health', v_state.health,
    'max_health', v_state.max_health,
    'hunger', v_state.hunger,
    'food_count', v_state.food_count,
    'is_dead', v_state.health = 0,
    'respawn_seconds', case
      when v_state.respawn_at is not null and v_state.respawn_at > v_now
      then greatest(0, ceil(extract(epoch from (v_state.respawn_at - v_now)))::integer)
      else 0
    end
  );
end;
$function$;
