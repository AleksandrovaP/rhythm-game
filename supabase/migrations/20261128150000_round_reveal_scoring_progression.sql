-- Synchronized round lifecycle: host reveal, scoring and next round.

CREATE OR REPLACE FUNCTION public.reveal_current_round(p_round_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_game_id uuid;
  v_status text;
BEGIN
  SELECT r.game_id, r.status INTO v_game_id, v_status
  FROM public.rounds r
  WHERE r.id = p_round_id
  FOR UPDATE;

  IF v_game_id IS NULL OR NOT private.is_game_host(v_game_id) THEN
    RAISE EXCEPTION 'Only the host can reveal this round';
  END IF;
  IF v_status <> 'active' THEN
    RAISE EXCEPTION 'This round has already been revealed';
  END IF;

  UPDATE public.answers a
  SET score =
    CASE WHEN floor(a.timeline_position / 10.0) = floor(s.release_year / 10.0)
      THEN 2 ELSE 0 END
    + CASE WHEN a.timeline_position = s.release_year THEN 1 ELSE 0 END
    + CASE WHEN lower(trim(coalesce(a.guessed_artist, ''))) = lower(trim(s.artist))
      THEN 1 ELSE 0 END
    + CASE WHEN lower(trim(coalesce(a.guessed_title, ''))) = lower(trim(s.title))
      THEN 1 ELSE 0 END
  FROM public.rounds r
  JOIN public.songs s ON s.id = r.song_id
  WHERE r.id = p_round_id AND a.round_id = r.id;

  UPDATE public.players p
  SET score = p.score + a.score
  FROM public.answers a
  WHERE a.round_id = p_round_id AND p.id = a.player_id;

  UPDATE public.rounds
  SET status = 'revealed', revealed_at = now()
  WHERE id = p_round_id;

  RETURN jsonb_build_object('status', 'revealed');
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
    RETURN jsonb_build_object('status', 'finished', 'round_number', 15);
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
    RAISE EXCEPTION 'The song catalogue does not contain enough unused songs';
  END IF;

  INSERT INTO public.rounds (game_id, song_id, round_number, status)
  VALUES (p_game_id, v_song.id, v_round_number, 'active')
  RETURNING id INTO v_round_id;

  UPDATE public.games SET current_round_id = v_round_id WHERE id = p_game_id;

  RETURN jsonb_build_object(
    'round_id', v_round_id,
    'round_number', v_round_number,
    'status', 'active',
    'song_title', v_song.title,
    'song_artist', v_song.artist,
    'release_year', v_song.release_year,
    'spotify_url', v_song.spotify_url
  );
END;
$$;

-- The host always sees the answer; players see it only after reveal.
CREATE OR REPLACE FUNCTION public.get_current_round(p_game_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_result jsonb;
  v_is_host boolean;
BEGIN
  IF auth.uid() IS NULL
     OR (NOT private.is_game_host(p_game_id)
         AND NOT private.is_game_member(p_game_id)) THEN
    RAISE EXCEPTION 'You are not a member of this room';
  END IF;

  v_is_host := private.is_game_host(p_game_id);

  SELECT CASE WHEN v_is_host OR r.status = 'revealed' THEN
    jsonb_build_object(
      'round_id', r.id, 'round_number', r.round_number, 'status', r.status,
      'song_title', s.title, 'song_artist', s.artist,
      'release_year', s.release_year, 'spotify_url', s.spotify_url
    )
  ELSE
    jsonb_build_object('round_id', r.id, 'round_number', r.round_number, 'status', r.status)
  END
  INTO v_result
  FROM public.games g
  JOIN public.rounds r ON r.id = g.current_round_id
  JOIN public.songs s ON s.id = r.song_id
  WHERE g.id = p_game_id;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.reveal_current_round(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_next_round(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reveal_current_round(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_next_round(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.get_current_round(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_current_round(uuid) TO authenticated;
