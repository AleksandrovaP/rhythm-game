-- Fix the answer counter (the host is not an answering player) and
-- end cleanly when the available catalogue has been exhausted.

CREATE OR REPLACE FUNCTION public.get_round_answer_status(p_round_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_game_id uuid;
  v_host_id uuid;
  v_total integer;
  v_submitted integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT r.game_id, g.host_id INTO v_game_id, v_host_id
  FROM public.rounds r
  JOIN public.games g ON g.id = r.game_id
  WHERE r.id = p_round_id;

  IF v_game_id IS NULL OR NOT private.is_game_host(v_game_id) THEN
    RAISE EXCEPTION 'Only the host can view answer status';
  END IF;

  SELECT count(*) INTO v_total
  FROM public.players p
  WHERE p.game_id = v_game_id
    AND p.user_id IS NOT NULL
    AND p.user_id IS DISTINCT FROM v_host_id;

  SELECT count(*) INTO v_submitted
  FROM public.answers a
  JOIN public.players p ON p.id = a.player_id
  WHERE a.round_id = p_round_id
    AND p.user_id IS DISTINCT FROM v_host_id;

  RETURN jsonb_build_object('submitted', v_submitted, 'total', v_total);
END;
$$;

CREATE OR REPLACE FUNCTION public.create_next_round(p_game_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_previous_round public.rounds%ROWTYPE;
  v_song record;
  v_round_id uuid;
  v_round_number integer;
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_game_host(p_game_id) THEN
    RAISE EXCEPTION 'Only the host can create the next round';
  END IF;

  PERFORM 1 FROM public.games
  WHERE id = p_game_id AND status = 'playing'
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Game is not active'; END IF;

  SELECT * INTO v_previous_round
  FROM public.rounds
  WHERE game_id = p_game_id
  ORDER BY round_number DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND OR v_previous_round.status <> 'revealed' THEN
    RAISE EXCEPTION 'Reveal the current round before continuing';
  END IF;

  v_round_number := v_previous_round.round_number + 1;
  IF v_round_number > 15 THEN
    UPDATE public.games SET status = 'finished' WHERE id = p_game_id;
    RETURN jsonb_build_object('status', 'finished', 'round_number', v_previous_round.round_number);
  END IF;

  SELECT s.id, s.title, s.artist, s.release_year, s.spotify_url INTO v_song
  FROM public.songs s
  WHERE NOT EXISTS (
    SELECT 1 FROM public.rounds r
    WHERE r.game_id = p_game_id AND r.song_id = s.id
  )
  ORDER BY random()
  LIMIT 1;

  IF v_song.id IS NULL THEN
    UPDATE public.games SET status = 'finished' WHERE id = p_game_id;
    RETURN jsonb_build_object('status', 'finished', 'round_number', v_previous_round.round_number);
  END IF;

  INSERT INTO public.rounds (game_id, song_id, round_number, status)
  VALUES (p_game_id, v_song.id, v_round_number, 'active')
  RETURNING id INTO v_round_id;

  UPDATE public.games SET current_round_id = v_round_id WHERE id = p_game_id;

  RETURN jsonb_build_object(
    'round_id', v_round_id, 'round_number', v_round_number, 'status', 'active',
    'song_title', v_song.title, 'song_artist', v_song.artist,
    'release_year', v_song.release_year, 'spotify_url', v_song.spotify_url
  );
END;
$$;
