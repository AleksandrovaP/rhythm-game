-- Keep the host out of the participant list and prevent host submissions.
CREATE OR REPLACE FUNCTION public.get_room_players(p_game_id uuid)
RETURNS TABLE(id uuid, nickname text, score integer, joined_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL
     OR (NOT private.is_game_host(p_game_id)
         AND NOT private.is_game_member(p_game_id)) THEN
    RAISE EXCEPTION 'You are not a member of this room';
  END IF;

  RETURN QUERY
  SELECT p.id, p.nickname, p.score, p.joined_at
  FROM public.players p
  JOIN public.games g ON g.id = p.game_id
  WHERE p.game_id = p_game_id
    AND p.user_id IS DISTINCT FROM g.host_id
  ORDER BY p.joined_at ASC;
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_round_answer(
  p_round_id uuid,
  p_timeline_position integer,
  p_guessed_artist text,
  p_guessed_title text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_game_id uuid;
  v_player_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT r.game_id INTO v_game_id
  FROM public.rounds r
  WHERE r.id = p_round_id AND r.status = 'active';

  IF v_game_id IS NULL THEN
    RAISE EXCEPTION 'This round is not accepting answers';
  END IF;

  IF private.is_game_host(v_game_id) THEN
    RAISE EXCEPTION 'The host cannot submit a player answer';
  END IF;

  SELECT p.id INTO v_player_id
  FROM public.players p
  WHERE p.game_id = v_game_id AND p.user_id = auth.uid();

  IF v_player_id IS NULL OR NOT private.is_game_member(v_game_id) THEN
    RAISE EXCEPTION 'You are not a player in this room';
  END IF;

  IF p_timeline_position < 1900 OR p_timeline_position > 2100 THEN
    RAISE EXCEPTION 'Choose a year between 1900 and 2100';
  END IF;

  IF length(coalesce(trim(p_guessed_artist), '')) > 120
     OR length(coalesce(trim(p_guessed_title), '')) > 160 THEN
    RAISE EXCEPTION 'Answer is too long';
  END IF;

  INSERT INTO public.answers (
    round_id, player_id, timeline_position, guessed_year,
    guessed_artist, guessed_title
  )
  VALUES (
    p_round_id, v_player_id, p_timeline_position, p_timeline_position,
    nullif(trim(p_guessed_artist), ''), nullif(trim(p_guessed_title), '')
  )
  ON CONFLICT (round_id, player_id) DO UPDATE SET
    timeline_position = EXCLUDED.timeline_position,
    guessed_year = EXCLUDED.guessed_year,
    guessed_artist = EXCLUDED.guessed_artist,
    guessed_title = EXCLUDED.guessed_title,
    submitted_at = now();
END;
$$;
