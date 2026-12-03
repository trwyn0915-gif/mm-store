-- Give the verified MM-00000061 player unlimited food servings.
-- The entitlement is derived from the canonical server-side player_id, never from client input.

create or replace function mm_private.unlimited_food_enabled()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
     and exists (
       select 1
         from public.world_players wp
        where wp.user_id = auth.uid()
          and wp.room_id = 'mm-world-main'
          and pg_catalog.regexp_replace(pg_catalog.upper(wp.player_id), '[^A-Z0-9]', '', 'g') = 'MM00000061'
     );
$$;

create or replace function mm_private.eat_unlimited_food_internal()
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
  if v_state.hunger >= 100 then
    raise exception 'Hunger is already full.' using errcode = '22023';
  end if;

  update mm_private.player_survival
     set hunger = least(100, hunger + 25),
         last_hunger_at = pg_catalog.clock_timestamp(),
         updated_at = pg_catalog.clock_timestamp()
   where user_id = v_uid;

  return mm_private.get_survival_internal();
end;
$$;

create or replace function public.mm_get_survival()
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_state jsonb;
  v_unlimited boolean;
begin
  v_state := mm_private.get_survival_internal();
  v_unlimited := mm_private.unlimited_food_enabled();
  return pg_catalog.jsonb_set(v_state, '{unlimited_food}', pg_catalog.to_jsonb(v_unlimited), true);
end;
$$;

create or replace function public.mm_eat_food()
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if mm_private.unlimited_food_enabled() then
    return mm_private.eat_unlimited_food_internal();
  end if;
  return mm_private.eat_food_internal();
end;
$$;

revoke all on function mm_private.unlimited_food_enabled() from public, anon, authenticated;
revoke all on function mm_private.eat_unlimited_food_internal() from public, anon, authenticated;
grant execute on function mm_private.unlimited_food_enabled() to authenticated;
grant execute on function mm_private.eat_unlimited_food_internal() to authenticated;

revoke all on function public.mm_get_survival() from public, anon;
revoke all on function public.mm_eat_food() from public, anon;
grant execute on function public.mm_get_survival() to authenticated;
grant execute on function public.mm_eat_food() to authenticated;
