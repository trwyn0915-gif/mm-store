create table if not exists public.mm_player_vitals (
  user_id uuid primary key references auth.users(id) on delete cascade,
  health integer not null default 100 check (health between 0 and 200),
  max_health integer not null default 100 check (max_health between 1 and 200),
  hunger integer not null default 100 check (hunger between 0 and 100),
  last_hunger_at timestamptz not null default now(),
  last_attack_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.mm_player_vitals enable row level security;
drop policy if exists "Players can read own vitals" on public.mm_player_vitals;
create policy "Players can read own vitals" on public.mm_player_vitals for select to authenticated using (auth.uid() = user_id);
revoke all on public.mm_player_vitals from anon, authenticated;
grant select on public.mm_player_vitals to authenticated;

create or replace function public.mm_get_vitals()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare uid uuid := auth.uid(); cid text; mh integer; rowv public.mm_player_vitals%rowtype;
begin
 if uid is null then raise exception 'authentication required'; end if;
 select character_id into cid from public.world_players where user_id=uid and room_id='mm-world-main';
 if cid is null then raise exception 'player not found'; end if;
 mh := case cid when 'robot' then 120 when 'knight' then 150 when 'wizard' then 90 when 'pirate' then 110 when 'astronaut' then 100 when 'zombie' then 130 when 'princess' then 95 else 100 end;
 insert into public.mm_player_vitals(user_id,health,max_health,hunger) values(uid,mh,mh,100)
 on conflict(user_id) do update set health=least(public.mm_player_vitals.health,excluded.max_health),max_health=excluded.max_health,updated_at=now();
 select * into rowv from public.mm_player_vitals where user_id=uid;
 return jsonb_build_object('health',rowv.health,'max_health',rowv.max_health,'hunger',rowv.hunger,'is_dead',rowv.health=0);
end $$;

create or replace function public.mm_attack_player(p_target_user_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare uid uuid := auth.uid(); a public.world_players%rowtype; t public.world_players%rowtype;
 av public.mm_player_vitals%rowtype; tv public.mm_player_vitals%rowtype;
 dmg integer; dist double precision; now_at timestamptz := now();
begin
 if uid is null then raise exception 'authentication required'; end if;
 if p_target_user_id is null or p_target_user_id=uid then raise exception 'invalid target'; end if;
 select * into a from public.world_players where user_id=uid and room_id='mm-world-main' for update;
 select * into t from public.world_players where user_id=p_target_user_id and room_id='mm-world-main' and last_seen_at >= now_at - interval '20 seconds' for update;
 if a.user_id is null or t.user_id is null then raise exception 'player unavailable'; end if;
 dist := pg_catalog.sqrt(pg_catalog.power(a.x-t.x,2)+pg_catalog.power(a.y-t.y,2));
 if dist > 650 then raise exception 'target out of range'; end if;
 if (a.x between 11200 and 13800 and a.y between 11200 and 13800) or (t.x between 11200 and 13800 and t.y between 11200 and 13800) then raise exception 'safe zone'; end if;
 insert into public.mm_player_vitals(user_id,health,max_health,hunger) values(uid,100,100,100) on conflict(user_id) do nothing;
 insert into public.mm_player_vitals(user_id,health,max_health,hunger) values(p_target_user_id,100,100,100) on conflict(user_id) do nothing;
 select * into av from public.mm_player_vitals where user_id=uid for update;
 select * into tv from public.mm_player_vitals where user_id=p_target_user_id for update;
 if av.health<=0 or tv.health<=0 then raise exception 'player is down'; end if;
 if av.last_attack_at is not null and av.last_attack_at>now_at-interval '1.2 seconds' then raise exception 'attack cooldown'; end if;
 dmg := case a.character_id when 'knight' then 15 when 'zombie' then 13 when 'robot' then 12 when 'pirate' then 11 else 10 end;
 update public.mm_player_vitals set last_attack_at=now_at where user_id=uid;
 update public.mm_player_vitals set health=greatest(0,health-dmg) where user_id=p_target_user_id returning * into tv;
 return jsonb_build_object('damage',dmg,'target_health',tv.health,'target_max_health',tv.max_health,'target_dead',tv.health=0,'target_display_name',t.display_name);
end $$;

revoke all on function public.mm_get_vitals() from public, anon;
revoke all on function public.mm_attack_player(uuid) from public, anon;
grant execute on function public.mm_get_vitals() to authenticated;
grant execute on function public.mm_attack_player(uuid) to authenticated;