-- Delete inactive guest accounts after 7 days and inactive Google accounts after 1 year.
-- Activity is refreshed by the game client every 10 minutes while connected.

create extension if not exists pg_cron;

create or replace function public.mm_touch_player_activity()
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;
  update public.world_players
     set last_seen_at = pg_catalog.clock_timestamp()
   where user_id = v_uid;
  return found;
end;
$function$;

revoke all on function public.mm_touch_player_activity() from public, anon;
grant execute on function public.mm_touch_player_activity() to authenticated;

create or replace function public.mm_cleanup_inactive_accounts()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_stale_ids uuid[];
  v_deleted_transfers integer := 0;
  v_deleted_accounts integer := 0;
begin
  select pg_catalog.array_agg(u.id)
    into v_stale_ids
    from auth.users u
    left join public.world_players wp on wp.user_id = u.id
   where
     (
       u.is_anonymous is true
       and pg_catalog.greatest(
         coalesce(wp.last_seen_at, u.created_at),
         coalesce(u.last_sign_in_at, u.created_at)
       ) < pg_catalog.clock_timestamp() - interval '7 days'
     )
     or
     (
       u.is_anonymous is false
       and (
         coalesce(u.raw_app_meta_data->'providers', '[]'::jsonb) ? 'google'
         or u.raw_app_meta_data->>'provider' = 'google'
       )
       and pg_catalog.greatest(
         coalesce(wp.last_seen_at, u.created_at),
         coalesce(u.last_sign_in_at, u.created_at)
       ) < pg_catalog.clock_timestamp() - interval '1 year'
     );

  if coalesce(pg_catalog.cardinality(v_stale_ids), 0) = 0 then
    return pg_catalog.jsonb_build_object('deleted_accounts', 0, 'deleted_coin_transfer_records', 0);
  end if;

  delete from public.mm_coin_transfers
   where sender_user_id = any(v_stale_ids)
      or recipient_user_id = any(v_stale_ids);
  get diagnostics v_deleted_transfers = row_count;

  delete from auth.users where id = any(v_stale_ids);
  get diagnostics v_deleted_accounts = row_count;

  return pg_catalog.jsonb_build_object(
    'deleted_accounts', v_deleted_accounts,
    'deleted_coin_transfer_records', v_deleted_transfers
  );
end;
$function$;

revoke all on function public.mm_cleanup_inactive_accounts() from public, anon, authenticated;

do $schedule$
begin
  if exists (select 1 from cron.job where jobname = 'mm-world-inactive-account-cleanup') then
    perform cron.unschedule(jobid)
      from cron.job
     where jobname = 'mm-world-inactive-account-cleanup';
  end if;
  perform cron.schedule(
    'mm-world-inactive-account-cleanup',
    '17 3 * * *',
    $job$select public.mm_cleanup_inactive_accounts();$job$
  );
end;
$schedule$;
