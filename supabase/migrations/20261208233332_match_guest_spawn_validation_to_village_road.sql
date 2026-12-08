CREATE OR REPLACE FUNCTION mm_private.save_player_internal(
  p_display_name text,
  p_character_id text,
  p_room_id text,
  p_x real,
  p_y real,
  p_facing text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_name text := left(btrim(coalesce(p_display_name, 'بازیکن')), 20);
  v_x real;
  v_y real;
  v_facing text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF p_room_id IS DISTINCT FROM 'mm-world-main' THEN
    RAISE EXCEPTION 'Invalid game room.' USING ERRCODE = '22023';
  END IF;

  IF char_length(v_name) < 2 THEN
    v_name := 'بازیکن';
  END IF;

  IF p_facing NOT IN ('up', 'down', 'left', 'right') THEN
    v_facing := 'down';
  ELSE
    v_facing := p_facing;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.mm_owned_characters
    WHERE user_id = v_uid AND character_id = p_character_id
  ) THEN
    RAISE EXCEPTION 'Character is not owned by this player.' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (SELECT 1 FROM public.world_players WHERE user_id = v_uid) THEN
    UPDATE public.world_players
       SET display_name = v_name,
           character_id = p_character_id,
           room_id = 'mm-world-main'
     WHERE user_id = v_uid;
  ELSE
    -- The current 3D village-loop spawn corridor maps to these world coordinates:
    -- x = 2500 + road.x * 8, y = 2500 + road.z * 8.
    -- The previous validation still used the removed/old spawn corridor and
    -- rejected every new guest account before the game could finish connecting.
    IF p_x IS NULL OR p_y IS NULL
       OR p_x < 1800 OR p_x > 3500
       OR p_y < 850 OR p_y > 1700 THEN
      RAISE EXCEPTION 'Invalid initial spawn position.' USING ERRCODE = '22023';
    END IF;

    v_x := p_x;
    v_y := p_y;

    INSERT INTO public.world_players(
      user_id, display_name, character_id, room_id, x, y, facing, level, experience
    )
    VALUES(
      v_uid, v_name, p_character_id, 'mm-world-main', v_x, v_y, v_facing, 1, 0
    );
  END IF;

  RETURN (
    SELECT jsonb_build_object(
      'user_id', w.user_id,
      'display_name', w.display_name,
      'character_id', w.character_id,
      'room_id', w.room_id,
      'x', w.x,
      'y', w.y,
      'facing', w.facing,
      'level', w.level,
      'experience', w.experience
    )
    FROM public.world_players w
    WHERE w.user_id = v_uid
  );
END;
$function$;
