CREATE OR REPLACE FUNCTION public.join_game(p_room_code text, p_nickname text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_game public.games%ROWTYPE;
  v_player_id uuid;
  v_nickname text := btrim(coalesce(p_nickname, ''));
  v_room_code text := upper(btrim(coalesce(p_room_code, '')));
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF length(v_nickname) < 1 OR length(v_nickname) > 24 THEN
    RAISE EXCEPTION 'Nickname must be between 1 and 24 characters';
  END IF;

  SELECT * INTO v_game
  FROM public.games
  WHERE room_code = v_room_code
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Room not found';
  END IF;

  IF v_game.status = 'playing' THEN
    RAISE EXCEPTION 'Game has already started';
  ELSIF v_game.status = 'finished' THEN
    RAISE EXCEPTION 'Game has already finished';
  ELSIF v_game.status <> 'waiting' THEN
    RAISE EXCEPTION 'Room is not accepting players';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.players
    WHERE game_id = v_game.id AND user_id = v_user_id
  ) THEN
    RAISE EXCEPTION 'You have already joined this room';
  END IF;

  INSERT INTO public.players (game_id, nickname, user_id)
  VALUES (v_game.id, v_nickname, v_user_id)
  RETURNING id INTO v_player_id;

  RETURN jsonb_build_object(
    'game_id', v_game.id,
    'room_code', v_game.room_code,
    'player_id', v_player_id,
    'nickname', v_nickname,
    'role', 'player'
  );
END;
$function$;
