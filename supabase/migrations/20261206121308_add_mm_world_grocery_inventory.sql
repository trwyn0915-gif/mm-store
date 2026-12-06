-- MM WORLD grocery shop: server-authoritative food inventory, stock, wallet charging and consumption.
create table if not exists mm_private.player_food_inventory (
  user_id uuid not null references auth.users(id) on delete cascade,
  slot smallint not null check (slot between 0 and 4),
  item_id text not null check (item_id in ('bread','apple','cheese','roast_chicken','carrot','fish','berries','soup')),
  quantity smallint not null check (quantity between 1 and 64),
  updated_at timestamptz not null default pg_catalog.now(),
  primary key (user_id, slot)
);
alter table mm_private.player_food_inventory enable row level security;
revoke all on table mm_private.player_food_inventory from public, anon, authenticated;

create table if not exists mm_private.grocery_stock (
  item_id text primary key check (item_id in ('bread','apple','cheese','roast_chicken','carrot','fish','berries','soup')),
  stock_count integer not null check (stock_count >= 0),
  updated_at timestamptz not null default pg_catalog.now()
);
alter table mm_private.grocery_stock enable row level security;
revoke all on table mm_private.grocery_stock from public, anon, authenticated;

insert into mm_private.grocery_stock(item_id, stock_count) values
 ('bread',5000),('apple',5000),('cheese',5000),('roast_chicken',5000),
 ('carrot',5000),('fish',5000),('berries',5000),('soup',5000)
on conflict (item_id) do nothing;

create or replace function mm_private.get_food_inventory_internal()
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_slots jsonb;
  v_balance bigint;
begin
  if v_uid is null then raise exception 'Authentication required.' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'slot', s.slot, 'item_id', i.item_id, 'quantity', coalesce(i.quantity, 0)
  ) order by s.slot), '[]'::jsonb)
  into v_slots
  from generate_series(0,4) as s(slot)
  left join mm_private.player_food_inventory i on i.user_id = v_uid and i.slot = s.slot;
  select balance into v_balance from public.mm_wallets where user_id = v_uid;
  return jsonb_build_object('slots',v_slots,'balance',coalesce(v_balance,0),'max_slots',5,'max_stack',64);
end;
$function$;

create or replace function mm_private.buy_grocery_food_internal(p_item_id text, p_quantity integer)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_price integer;
  v_total bigint;
  v_stock integer;
  v_balance bigint;
  v_remaining integer;
  v_slot integer;
  v_item text;
  v_qty integer;
  v_has_slot boolean;
  v_add integer;
begin
  if v_uid is null then raise exception 'Authentication required.' using errcode = '42501'; end if;
  if p_quantity is null or p_quantity < 1 or p_quantity > 64 then
    raise exception 'Quantity must be between 1 and 64.' using errcode = '22023';
  end if;
  v_price := case p_item_id
    when 'bread' then 12 when 'apple' then 8 when 'cheese' then 18
    when 'roast_chicken' then 35 when 'carrot' then 7 when 'fish' then 28
    when 'berries' then 10 when 'soup' then 30 else null end;
  if v_price is null then raise exception 'Unknown grocery item.' using errcode = '22023'; end if;
  if not exists (
    select 1 from public.world_players
    where user_id = v_uid and room_id = 'mm-world-main'
      and last_seen_at > pg_catalog.clock_timestamp() - interval '90 seconds'
  ) then raise exception 'Enter the main world before shopping.' using errcode = '22023'; end if;
  select stock_count into v_stock from mm_private.grocery_stock where item_id = p_item_id for update;
  if not found or v_stock < p_quantity then raise exception 'Not enough stock for this item.' using errcode = '22023'; end if;
  select balance into v_balance from public.mm_wallets where user_id = v_uid for update;
  if not found then raise exception 'Wallet not found.' using errcode = 'P0002'; end if;
  v_total := v_price::bigint * p_quantity;
  if v_balance < v_total then raise exception 'Not enough coins.' using errcode = '22023'; end if;
  perform 1 from mm_private.player_food_inventory where user_id = v_uid order by slot for update;
  v_remaining := p_quantity;
  for v_slot in 0..4 loop
    select item_id, quantity into v_item, v_qty
    from mm_private.player_food_inventory
    where user_id = v_uid and slot = v_slot for update;
    v_has_slot := found;
    if v_has_slot and v_item = p_item_id and v_qty < 64 then
      v_add := least(64 - v_qty, v_remaining);
      update mm_private.player_food_inventory
      set quantity = quantity + v_add, updated_at = pg_catalog.clock_timestamp()
      where user_id = v_uid and slot = v_slot;
      v_remaining := v_remaining - v_add;
    elsif not v_has_slot then
      v_add := least(64, v_remaining);
      insert into mm_private.player_food_inventory(user_id,slot,item_id,quantity)
      values (v_uid,v_slot,p_item_id,v_add);
      v_remaining := v_remaining - v_add;
    end if;
    exit when v_remaining = 0;
  end loop;
  if v_remaining > 0 then raise exception 'Inventory is full. Free a slot before buying.' using errcode = '22023'; end if;
  update mm_private.grocery_stock
  set stock_count = stock_count - p_quantity, updated_at = pg_catalog.clock_timestamp()
  where item_id = p_item_id;
  update public.mm_wallets
  set balance = balance - v_total, updated_at = pg_catalog.clock_timestamp()
  where user_id = v_uid;
  return jsonb_build_object(
    'success',true,'item_id',p_item_id,'quantity',p_quantity,
    'unit_price',v_price,'total_price',v_total,'balance',v_balance-v_total,
    'inventory',mm_private.get_food_inventory_internal()
  );
end;
$function$;

create or replace function mm_private.consume_grocery_food_internal(p_slot smallint)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_item text;
  v_qty integer;
  v_hunger_gain integer;
  v_state mm_private.player_survival%rowtype;
  v_survival jsonb;
begin
  if v_uid is null then raise exception 'Authentication required.' using errcode = '42501'; end if;
  if p_slot is null or p_slot < 0 or p_slot > 4 then raise exception 'Invalid inventory slot.' using errcode = '22023'; end if;
  perform mm_private.ensure_survival_internal(v_uid);
  select * into v_state from mm_private.player_survival where user_id = v_uid for update;
  if v_state.health = 0 then raise exception 'You cannot eat while waiting to respawn.' using errcode = '22023'; end if;
  if v_state.hunger >= 100 then raise exception 'Hunger is already full.' using errcode = '22023'; end if;
  select item_id,quantity into v_item,v_qty from mm_private.player_food_inventory
  where user_id = v_uid and slot = p_slot for update;
  if not found then raise exception 'This inventory slot is empty.' using errcode = '22023'; end if;
  v_hunger_gain := case v_item
    when 'bread' then 20 when 'apple' then 15 when 'cheese' then 25
    when 'roast_chicken' then 40 when 'carrot' then 12 when 'fish' then 32
    when 'berries' then 12 when 'soup' then 38 else null end;
  if v_hunger_gain is null then raise exception 'This item cannot be eaten.' using errcode = '22023'; end if;
  if v_qty = 1 then
    delete from mm_private.player_food_inventory where user_id = v_uid and slot = p_slot;
  else
    update mm_private.player_food_inventory set quantity = quantity - 1, updated_at = pg_catalog.clock_timestamp()
    where user_id = v_uid and slot = p_slot;
  end if;
  update mm_private.player_survival
  set hunger = least(100,hunger+v_hunger_gain), last_hunger_at = pg_catalog.clock_timestamp(),
      updated_at = pg_catalog.clock_timestamp()
  where user_id = v_uid;
  v_survival := mm_private.get_survival_internal();
  return jsonb_build_object(
    'success',true,'item_id',v_item,'hunger_gain',v_hunger_gain,
    'survival',v_survival,'inventory',mm_private.get_food_inventory_internal()
  );
end;
$function$;

create or replace function public.mm_get_food_inventory()
returns jsonb language plpgsql security invoker set search_path = ''
as $function$
begin
  if auth.uid() is null then raise exception 'Authentication required.' using errcode = '42501'; end if;
  return mm_private.get_food_inventory_internal();
end;
$function$;
create or replace function public.mm_buy_food(p_item_id text, p_quantity integer default 1)
returns jsonb language plpgsql security invoker set search_path = ''
as $function$
begin
  if auth.uid() is null then raise exception 'Authentication required.' using errcode = '42501'; end if;
  return mm_private.buy_grocery_food_internal(p_item_id,p_quantity);
end;
$function$;
create or replace function public.mm_consume_food(p_slot smallint)
returns jsonb language plpgsql security invoker set search_path = ''
as $function$
begin
  if auth.uid() is null then raise exception 'Authentication required.' using errcode = '42501'; end if;
  return mm_private.consume_grocery_food_internal(p_slot);
end;
$function$;

revoke all on function public.mm_get_food_inventory() from public, anon;
revoke all on function public.mm_buy_food(text,integer) from public, anon;
revoke all on function public.mm_consume_food(smallint) from public, anon;
grant execute on function public.mm_get_food_inventory() to authenticated;
grant execute on function public.mm_buy_food(text,integer) to authenticated;
grant execute on function public.mm_consume_food(smallint) to authenticated;
