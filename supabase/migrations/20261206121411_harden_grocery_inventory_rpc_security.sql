-- Keep exposed RPC wrappers invoker-scoped. Private helpers enforce auth.uid().
alter function public.mm_get_food_inventory() security invoker;
alter function public.mm_buy_food(text, integer) security invoker;
alter function public.mm_consume_food(smallint) security invoker;
revoke all on function mm_private.get_food_inventory_internal() from public, anon;
revoke all on function mm_private.buy_grocery_food_internal(text, integer) from public, anon;
revoke all on function mm_private.consume_grocery_food_internal(smallint) from public, anon;
grant execute on function mm_private.get_food_inventory_internal() to authenticated;
grant execute on function mm_private.buy_grocery_food_internal(text, integer) to authenticated;
grant execute on function mm_private.consume_grocery_food_internal(smallint) to authenticated;
