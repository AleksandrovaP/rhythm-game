-- End a running game early. The current round is scored only when every player
-- (excluding the host) has submitted an answer.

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
AS $function$
DECLARE
  v_game_id uuid;
  v_player_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  -- Serialize answer submission with early game termination.
  SELECT r.game_id INTO v_game_id
  FROM public.rounds r
  JOIN public.games g ON g.id = r.game_id
  WHERE r.id = p_round_id
    AND r.status = 'active'
    AND g.status = 'playing'
  FOR UPDATE OF g;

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
$function$;

CREATE OR REPLACE FUNCTION public.finish_game_early(p_game_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_game_status text;
  v_host_id uuid;
  v_round_id uuid;
  v_round_status text;
  v_round_number integer;
  v_total_players integer := 0;
  v_submitted_players integer := 0;
  v_current_round_scored boolean := false;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT g.status, g.host_id, g.current_round_id
  INTO v_game_status, v_host_id, v_round_id
  FROM public.games g
  WHERE g.id = p_game_id
  FOR UPDATE;

  IF v_game_status IS NULL OR v_host_id IS DISTINCT FROM auth.uid()
     OR NOT private.is_game_host(p_game_id) THEN
    RAISE EXCEPTION 'Only the host can finish this game';
  END IF;

  IF v_game_status <> 'playing' THEN
    RAISE EXCEPTION 'This game is not currently running';
  END IF;

  IF v_round_id IS NOT NULL THEN
    SELECT r.status, r.round_number
    INTO v_round_status, v_round_number
    FROM public.rounds r
    WHERE r.id = v_round_id AND r.game_id = p_game_id
    FOR UPDATE;

    IF v_round_status = 'active' THEN
      SELECT count(*)::integer INTO v_total_players
      FROM public.players p
      WHERE p.game_id = p_game_id
        AND p.user_id IS DISTINCT FROM v_host_id;

      SELECT count(*)::integer INTO v_submitted_players
      FROM public.answers a
      JOIN public.players p ON p.id = a.player_id
      WHERE a.round_id = v_round_id
        AND p.game_id = p_game_id
        AND p.user_id IS DISTINCT FROM v_host_id;

      IF v_total_players > 0 AND v_submitted_players = v_total_players THEN
        PERFORM public.reveal_current_round(v_round_id);
        v_current_round_scored := true;
      END IF;
    ELSIF v_round_status = 'revealed' THEN
      v_current_round_scored := true;
    END IF;
  END IF;

  UPDATE public.games
  SET status = 'finished', current_round_id = NULL
  WHERE id = p_game_id;

  RETURN jsonb_build_object(
    'status', 'finished',
    'current_round_scored', v_current_round_scored,
    'round_number', v_round_number
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.submit_round_answer(uuid, integer, text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_round_answer(uuid, integer, text, text)
  TO authenticated;

REVOKE ALL ON FUNCTION public.finish_game_early(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finish_game_early(uuid) TO authenticated;