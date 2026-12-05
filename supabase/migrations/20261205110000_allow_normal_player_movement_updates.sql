-- Keep movement validation server-authoritative while allowing normal client movement
-- across mobile frame-rate and network-latency variation.
create or replace function mm_private.update_player_position_internal(p_x real, p_y real, p_facing text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_old_x real;
  v_old_y real;
  v_position_updated_at timestamptz;
  v_elapsed double precision;
  v_max_distance double precision;
  v_distance double precision;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;
  if p_x is null or p_y is null or p_x < 30 or p_x > 4970 or p_y < 30 or p_y > 4970 then
    raise exception 'Invalid player position.' using errcode = '22023';
  end if;

  select x, y, position_updated_at
    into v_old_x, v_old_y, v_position_updated_at
    from public.world_players
   where user_id = v_uid and room_id = 'mm-world-main'
   for update;
  if not found then
    raise exception 'Player profile is not ready.' using errcode = 'P0002';
  end if;

  v_elapsed := greatest(0, least(2.0, extract(epoch from (pg_catalog.clock_timestamp() - v_position_updated_at))));
  if v_elapsed < 0.25 then
    raise exception 'Movement update too frequent.' using errcode = '22023';
  end if;

  -- The game moves at about 40.6 position units/second. The extra margin
  -- absorbs ordinary request jitter without allowing unrestricted teleports.
  v_max_distance := 8 + (v_elapsed * 50);
  v_distance := sqrt(power(p_x - v_old_x, 2) + power(p_y - v_old_y, 2));
  if v_distance > v_max_distance then
    raise exception 'Movement rejected by server validation.' using errcode = '22023';
  end if;

  perform pg_catalog.set_config('mm.allow_position_update', 'on', true);
  update public.world_players
     set x = p_x, y = p_y,
         facing = case when p_facing in ('up', 'down', 'left', 'right') then p_facing else 'down' end,
         position_updated_at = pg_catalog.clock_timestamp()
   where user_id = v_uid;
  perform pg_catalog.set_config('mm.allow_position_update', 'off', true);
  return true;
end;
$$;