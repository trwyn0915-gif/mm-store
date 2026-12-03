-- MM WORLD survival and PvP: server-authoritative health, hunger, food and combat.
-- No client may write survival state or choose damage values.

create table if not exists mm_private.player_survival (
  user_id uuid primary key references auth.users(id) on delete cascade,
  health smallint not null check (health between 0 and 100),
  max_health smallint not null check (max_health between 1 and 100),
  hunger smallint not null default 100 check (hunger between 0 and 100),
  food_count smallint not null default 5 check (food_count between 0 and 20),
  last_hunger_at timestamptz not null default pg_catalog.clock_timestamp(),
  last_regen_at timestamptz not null default pg_catalog.clock_timestamp(),
  last_attack_at timestamptz,
  respawn_at timestamptz,
  updated_at timestamptz not null default pg_catalog.clock_timestamp()
);

alter table mm_private.player_survival enable row level security;
revoke all on table mm_private.player_survival from public, anon, authenticated;

create or replace function mm_private.character_max_health(p_character_id text)
returns smallint
language sql
immutable
set search_path = ''
as $$
  select case p_character_id
    when 'hero' then 100
    when 'robot' then 95
    when 'knight' then 90
    when 'wizard' then 70
    when 'pirate' then 85
    when 'astronaut' then 80
    when 'zombie' then 75
    when 'princess' then 65
    when 'teal' then 100
    when 'gold' then 100
    when 'violet' then 100
    when 'red' then 100
    else 100
  end::smallint;
$$;

create or replace function mm_private.ensure_survival_internal(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_character_id text;
  v_new_max smallint;
  v_old_max smallint;
  v_health smallint;
begin
  if p_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  select wp.character_id
    into v_character_id
    from public.world_players wp
   where wp.user_id = p_user_id
     and wp.room_id = 'mm-world-main'
   for update;

  if not found then
    raise exception 'Player profile is not ready.' using errcode = 'P0002';
  end if;

  v_new_max := mm_private.character_max_health(v_character_id);
  if v_new_max is null then
    raise exception 'Invalid player character.' using errcode = '22023';
  end if;

  insert into mm_private.player_survival(user_id, health, max_health, hunger, food_count)
  values (p_user_id, v_new_max, v_new_max, 100, 5)
  on conflict (user_id) do nothing;

  select ps.max_health, ps.health
    into v_old_max, v_health
    from mm_private.player_survival ps
   where ps.user_id = p_user_id
   for update;

  if v_old_max is distinct from v_new_max then
    v_health := case
      when v_health = 0 then 0
      else greatest(1, round(v_health::numeric * v_new_max / v_old_max)::smallint)
    end;
    update mm_private.player_survival
       set health = least(v_new_max, v_health),
           max_health = v_new_max,
           updated_at = pg_catalog.clock_timestamp()
     where user_id = p_user_id;
  end if;
end;
$$;

create or replace function mm_private.get_survival_internal()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_state mm_private.player_survival%rowtype;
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

  -- This heartbeat keeps stationary players eligible as live PvP targets.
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
    -- Limit catch-up to five minutes so long offline periods do not empty hunger.
    v_hunger_elapsed := least(300, greatest(0, floor(extract(epoch from (v_now - v_state.last_hunger_at)))::integer));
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
      -- Regeneration catches up by at most 15 seconds after a pause/reconnect.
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
$$;

create or replace function mm_private.eat_food_internal()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_state mm_private.player_survival%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  perform mm_private.ensure_survival_internal(v_uid);
  select * into v_state
    from mm_private.player_survival
   where user_id = v_uid
   for update;

  if v_state.health = 0 then
    raise exception 'You cannot eat while waiting to respawn.' using errcode = '22023';
  end if;
  if v_state.food_count < 1 then
    raise exception 'No food servings left.' using errcode = '22023';
  end if;
  if v_state.hunger >= 100 then
    raise exception 'Hunger is already full.' using errcode = '22023';
  end if;

  update mm_private.player_survival
     set food_count = food_count - 1,
         hunger = least(100, hunger + 25),
         last_hunger_at = pg_catalog.clock_timestamp(),
         updated_at = pg_catalog.clock_timestamp()
   where user_id = v_uid;

  return mm_private.get_survival_internal();
end;
$$;

create or replace function mm_private.attack_player_internal(p_target_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;
  if p_target_user_id is null or p_target_user_id = v_uid then
    raise exception 'Choose another player.' using errcode = '22023';
  end if;

  -- Lock canonical player rows in a deterministic order before checking positions.
  perform wp.user_id
    from public.world_players wp
   where wp.user_id in (v_uid, p_target_user_id)
     and wp.room_id = 'mm-world-main'
   order by wp.user_id
   for update;

  select wp.x, wp.y, wp.character_id, wp.display_name, wp.last_seen_at
    into v_attacker
    from public.world_players wp
   where wp.user_id = v_uid and wp.room_id = 'mm-world-main';
  if not found or v_attacker.last_seen_at < v_now - interval '30 seconds' then
    raise exception 'Your player session is not active.' using errcode = 'P0002';
  end if;

  select wp.x, wp.y, wp.character_id, wp.display_name, wp.last_seen_at
    into v_target
    from public.world_players wp
   where wp.user_id = p_target_user_id and wp.room_id = 'mm-world-main';
  if not found or v_target.last_seen_at < v_now - interval '30 seconds' then
    raise exception 'That player is no longer nearby.' using errcode = 'P0002';
  end if;

  -- Safe zones: initial spawn and the village guard square.
  if sqrt(pg_catalog.power(v_attacker.x - 2500, 2) + pg_catalog.power(v_attacker.y - 2500, 2)) <= 190
     or sqrt(pg_catalog.power(v_target.x - 2500, 2) + pg_catalog.power(v_target.y - 2500, 2)) <= 190
     or sqrt(pg_catalog.power(v_attacker.x - 3470.833333, 2) + pg_catalog.power(v_attacker.y - 3383.333333, 2)) <= 180
     or sqrt(pg_catalog.power(v_target.x - 3470.833333, 2) + pg_catalog.power(v_target.y - 3383.333333, 2)) <= 180 then
    raise exception 'Combat is disabled in safe zones.' using errcode = '22023';
  end if;

  if sqrt(pg_catalog.power(v_attacker.x - v_target.x, 2) + pg_catalog.power(v_attacker.y - v_target.y, 2)) > 120 then
    raise exception 'Move closer to that player.' using errcode = '22023';
  end if;

  perform mm_private.ensure_survival_internal(v_uid);
  perform mm_private.ensure_survival_internal(p_target_user_id);

  -- Lock both survival rows in the same order to avoid concurrent attack deadlocks.
  perform ps.user_id
    from mm_private.player_survival ps
   where ps.user_id in (v_uid, p_target_user_id)
   order by ps.user_id
   for update;

  select * into v_attacker_state
    from mm_private.player_survival
   where user_id = v_uid;
  select * into v_target_state
    from mm_private.player_survival
   where user_id = p_target_user_id;

  if v_attacker_state.health = 0 then
    raise exception 'You must respawn before attacking.' using errcode = '22023';
  end if;
  if v_target_state.health = 0 then
    raise exception 'That player is waiting to respawn.' using errcode = '22023';
  end if;
  if v_attacker_state.last_attack_at is not null
     and v_now - v_attacker_state.last_attack_at < interval '1.2 seconds' then
    raise exception 'Wait before attacking again.' using errcode = '22023';
  end if;

  v_target_health := greatest(0, v_target_state.health - v_damage);
  v_target_respawn := case when v_target_health = 0 then v_now + interval '8 seconds' else null end;

  update mm_private.player_survival
     set last_attack_at = v_now,
         updated_at = v_now
   where user_id = v_uid;

  update mm_private.player_survival
     set health = v_target_health,
         respawn_at = v_target_respawn,
         updated_at = v_now
   where user_id = p_target_user_id;

  return pg_catalog.jsonb_build_object(
    'success', true,
    'damage', v_damage,
    'target_display_name', v_target.display_name,
    'target_health', v_target_health,
    'target_max_health', v_target_state.max_health,
    'target_dead', v_target_health = 0
  );
end;
$$;

create or replace function public.mm_get_survival()
returns jsonb
language sql
security invoker
set search_path = ''
as $$ select mm_private.get_survival_internal(); $$;

create or replace function public.mm_eat_food()
returns jsonb
language sql
security invoker
set search_path = ''
as $$ select mm_private.eat_food_internal(); $$;

create or replace function public.mm_attack_player(p_target_user_id uuid)
returns jsonb
language sql
security invoker
set search_path = ''
as $$ select mm_private.attack_player_internal(p_target_user_id); $$;

revoke all on function mm_private.character_max_health(text) from public, anon, authenticated;
revoke all on function mm_private.ensure_survival_internal(uuid) from public, anon, authenticated;
revoke all on function mm_private.get_survival_internal() from public, anon;
revoke all on function mm_private.eat_food_internal() from public, anon;
revoke all on function mm_private.attack_player_internal(uuid) from public, anon;
grant execute on function mm_private.get_survival_internal() to authenticated;
grant execute on function mm_private.eat_food_internal() to authenticated;
grant execute on function mm_private.attack_player_internal(uuid) to authenticated;

revoke all on function public.mm_get_survival() from public, anon;
revoke all on function public.mm_eat_food() from public, anon;
revoke all on function public.mm_attack_player(uuid) from public, anon;
grant execute on function public.mm_get_survival() to authenticated;
grant execute on function public.mm_eat_food() to authenticated;
grant execute on function public.mm_attack_player(uuid) to authenticated;
