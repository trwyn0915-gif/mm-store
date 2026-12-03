alter table public.mm_player_vitals
 add column if not exists food_count integer not null default 5 check (food_count between 0 and 20),
 add column if not exists respawn_at timestamptz;

create or replace function public.mm_get_survival()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare uid uuid := auth.uid(); cid text; mh integer; rowv public.mm_player_vitals%rowtype;
 elapsed integer; now_at timestamptz := now();
begin
 if uid is null then raise exception 'authentication required'; end if;
 select character_id into cid from public.world_players where user_id=uid and room_id='mm-world-main';
 if cid is null then raise exception 'player not found'; end if;
 mh := case cid when 'robot' then 95 when 'knight' then 100 when 'wizard' then 70 when 'pirate' then 85 when 'astronaut' then 80 when 'zombie' then 95 when 'princess' then 75 else 100 end;
 insert into public.mm_player_vitals(user_id,health,max_health,hunger,food_count) values(uid,mh,mh,100,5)
 on conflict(user_id) do update set max_health=excluded.max_health,health=least(public.mm_player_vitals.health,excluded.max_health),updated_at=now_at;
 select * into rowv from public.mm_player_vitals where user_id=uid for update;
 if rowv.health=0 and rowv.respawn_at is not null and rowv.respawn_at<=now_at then
   update public.mm_player_vitals set health=max_health,hunger=greatest(hunger,50),respawn_at=null,updated_at=now_at where user_id=uid returning * into rowv;
   update public.world_players set x=2500,y=2500,last_seen_at=now_at,updated_at=now_at where user_id=uid;
 end if;
 elapsed := greatest(0,floor(extract(epoch from (now_at-rowv.last_hunger_at))/300)::integer);
 if elapsed>0 then update public.mm_player_vitals set hunger=greatest(0,hunger-elapsed),last_hunger_at=now_at,updated_at=now_at where user_id=uid returning * into rowv; end if;
 return jsonb_build_object('health',rowv.health,'max_health',rowv.max_health,'hunger',rowv.hunger,'food_count',rowv.food_count,'is_dead',rowv.health=0,'respawn_seconds',case when rowv.respawn_at is null then 0 else greatest(0,ceil(extract(epoch from (rowv.respawn_at-now_at)))::integer) end);
end $$;

create or replace function public.mm_eat_food()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare uid uuid := auth.uid(); rowv public.mm_player_vitals%rowtype;
begin
 if uid is null then raise exception 'authentication required'; end if;
 select * into rowv from public.mm_player_vitals where user_id=uid for update;
 if rowv.user_id is null then raise exception 'survival status not initialized'; end if;
 if rowv.health=0 then raise exception 'player is down'; end if;
 if rowv.food_count<1 then raise exception 'No food'; end if;
 if rowv.hunger>=100 then raise exception 'already full'; end if;
 update public.mm_player_vitals set food_count=food_count-1,hunger=least(100,hunger+35),health=case when hunger>=80 then least(max_health,health+5) else health end,updated_at=now() where user_id=uid returning * into rowv;
 return jsonb_build_object('health',rowv.health,'max_health',rowv.max_health,'hunger',rowv.hunger,'food_count',rowv.food_count,'is_dead',rowv.health=0,'respawn_seconds',0);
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
 select * into t from public.world_players where user_id=p_target_user_id and room_id='mm-world-main' and last_seen_at>=now_at-interval '20 seconds' for update;
 if a.user_id is null or t.user_id is null then raise exception 'player no longer nearby'; end if;
 dist:=pg_catalog.sqrt(pg_catalog.power(a.x-t.x,2)+pg_catalog.power(a.y-t.y,2));
 if dist>120 then raise exception 'Move closer to target'; end if;
 if pg_catalog.sqrt(pg_catalog.power(a.x-2500,2)+pg_catalog.power(a.y-2500,2))<420 or pg_catalog.sqrt(pg_catalog.power(t.x-2500,2)+pg_catalog.power(t.y-2500,2))<420 then raise exception 'safe zones'; end if;
 insert into public.mm_player_vitals(user_id,health,max_health,hunger,food_count) values(uid,case a.character_id when 'robot' then 95 when 'knight' then 100 when 'wizard' then 70 when 'pirate' then 85 when 'astronaut' then 80 when 'zombie' then 95 when 'princess' then 75 else 100 end,case a.character_id when 'robot' then 95 when 'knight' then 100 when 'wizard' then 70 when 'pirate' then 85 when 'astronaut' then 80 when 'zombie' then 95 when 'princess' then 75 else 100 end,100,5) on conflict(user_id) do nothing;
 insert into public.mm_player_vitals(user_id,health,max_health,hunger,food_count) values(p_target_user_id,case t.character_id when 'robot' then 95 when 'knight' then 100 when 'wizard' then 70 when 'pirate' then 85 when 'astronaut' then 80 when 'zombie' then 95 when 'princess' then 75 else 100 end,case t.character_id when 'robot' then 95 when 'knight' then 100 when 'wizard' then 70 when 'pirate' then 85 when 'astronaut' then 80 when 'zombie' then 95 when 'princess' then 75 else 100 end,100,5) on conflict(user_id) do nothing;
 select * into av from public.mm_player_vitals where user_id=uid for update;
 select * into tv from public.mm_player_vitals where user_id=p_target_user_id for update;
 if av.health<=0 then raise exception 'attacker is down'; end if;
 if tv.health<=0 then raise exception 'target is down'; end if;
 if av.last_attack_at is not null and av.last_attack_at>now_at-interval '1.2 seconds' then raise exception 'Wait before attacking again'; end if;
 dmg:=case a.character_id when 'knight' then 15 when 'zombie' then 13 when 'robot' then 12 when 'pirate' then 11 else 10 end;
 update public.mm_player_vitals set last_attack_at=now_at,updated_at=now_at where user_id=uid;
 update public.mm_player_vitals set health=greatest(0,health-dmg),respawn_at=case when health-dmg<=0 then now_at+interval '15 seconds' else respawn_at end,updated_at=now_at where user_id=p_target_user_id returning * into tv;
 return jsonb_build_object('damage',dmg,'target_health',tv.health,'target_max_health',tv.max_health,'target_dead',tv.health=0,'target_display_name',t.display_name);
end $$;

revoke all on function public.mm_get_survival() from public, anon;
revoke all on function public.mm_eat_food() from public, anon;
revoke all on function public.mm_attack_player(uuid) from public, anon;
grant execute on function public.mm_get_survival() to authenticated;
grant execute on function public.mm_eat_food() to authenticated;
grant execute on function public.mm_attack_player(uuid) to authenticated;