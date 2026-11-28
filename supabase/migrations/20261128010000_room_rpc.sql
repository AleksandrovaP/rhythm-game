-- Secure room creation and joining through Supabase RPC.
-- The functions run with elevated privileges, but bind every action to auth.uid().

CREATE OR REPLACE FUNCTION public.create_game(p_nickname text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_room_code text;
  v_game_id uuid;
  v_player_id uuid;
  v_nickname text := btrim(coalesce(p_nickname, ''));
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF length(v_nickname) < 1 OR length(v_nickname) > 24 THEN
    RAISE EXCEPTION 'Nickname must be between 1 and 24 characters';
  END IF;

  LOOP
    v_room_code := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
    PERFORM pg_advisory_xact_lock(hashtext(v_room_code));
    EXIT WHEN NOT EXISTS (
      SELECT 1 FROM public.games WHERE room_code = v_room_code
    );
  END LOOP;

  INSERT INTO public.games (room_code, status, host_id)
  VALUES (v_room_code, 'waiting', v_user_id)
  RETURNING id INTO v_game_id;

  INSERT INTO public.players (game_id, nickname, user_id)
  VALUES (v_game_id, v_nickname, v_user_id)
  RETURNING id INTO v_player_id;

  RETURN jsonb_build_object(
    'game_id', v_game_id,
    'room_code', v_room_code,
    'player_id', v_player_id,
    'nickname', v_nickname,
    'role', 'host'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.join_game(p_room_code text, p_nickname text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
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

  IF NOT FOUND OR v_game.status <> 'waiting' THEN
    RAISE EXCEPTION 'Room not found or game has already started';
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
$$;

REVOKE ALL ON FUNCTION public.create_game(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.join_game(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_game(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.join_game(text, text) TO authenticated;
