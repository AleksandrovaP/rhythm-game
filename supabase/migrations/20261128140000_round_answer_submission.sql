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

  SELECT r.game_id INTO v_game_id
  FROM public.rounds r
  WHERE r.id = p_round_id AND r.status = 'active';

  IF v_game_id IS NULL THEN
    RAISE EXCEPTION 'This round is not accepting answers';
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

CREATE OR REPLACE FUNCTION public.get_round_answer_status(p_round_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_game_id uuid;
  v_total integer;
  v_submitted integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT r.game_id INTO v_game_id
  FROM public.rounds r
  WHERE r.id = p_round_id;

  IF v_game_id IS NULL OR NOT private.is_game_host(v_game_id) THEN
    RAISE EXCEPTION 'Only the host can view answer status';
  END IF;

  SELECT count(*) INTO v_total
  FROM public.players p WHERE p.game_id = v_game_id AND p.user_id IS NOT NULL;

  SELECT count(*) INTO v_submitted
  FROM public.answers a WHERE a.round_id = p_round_id;

  RETURN jsonb_build_object('submitted', v_submitted, 'total', v_total);
END;
$function$;

REVOKE ALL ON FUNCTION public.submit_round_answer(uuid, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_round_answer(uuid, integer, text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.get_round_answer_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_round_answer_status(uuid) TO authenticated;