-- Expose per-round scores on the read-only TV display.
-- Only revealed rounds are returned; active/unrevealed round scores remain hidden.

CREATE OR REPLACE FUNCTION public.get_display_state(p_room_code text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_game public.games%ROWTYPE;
  v_round record;
  v_players jsonb;
  v_rounds jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_game
  FROM public.games
  WHERE room_code = upper(btrim(coalesce(p_room_code, '')));

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Room not found';
  END IF;

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object('round_number', r.round_number)
      ORDER BY r.round_number
    ),
    '[]'::jsonb
  )
  INTO v_rounds
  FROM public.rounds r
  WHERE r.game_id = v_game.id
    AND r.status = 'revealed';

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'nickname', p.nickname,
        'score', p.score,
        'round_scores', coalesce((
          SELECT jsonb_agg(
            jsonb_build_object(
              'round_number', r.round_number,
              'score', coalesce(a.score, 0)
            )
            ORDER BY r.round_number
          )
          FROM public.rounds r
          LEFT JOIN public.answers a
            ON a.round_id = r.id
           AND a.player_id = p.id
          WHERE r.game_id = v_game.id
            AND r.status = 'revealed'
        ), '[]'::jsonb)
      )
      ORDER BY p.score DESC, p.joined_at ASC
    ),
    '[]'::jsonb
  )
  INTO v_players
  FROM public.players p
  WHERE p.game_id = v_game.id
    AND p.user_id IS DISTINCT FROM v_game.host_id;

  SELECT r.id, r.round_number, r.status, s.title, s.artist, s.release_year
  INTO v_round
  FROM public.rounds r
  JOIN public.songs s ON s.id = r.song_id
  WHERE r.id = v_game.current_round_id;

  RETURN jsonb_build_object(
    'room_code', v_game.room_code,
    'game_status', v_game.status,
    'round', CASE WHEN v_round.id IS NULL THEN NULL
      WHEN v_round.status = 'revealed' THEN jsonb_build_object(
        'round_number', v_round.round_number,
        'status', v_round.status,
        'song_title', v_round.title,
        'song_artist', v_round.artist,
        'release_year', v_round.release_year
      )
      ELSE jsonb_build_object(
        'round_number', v_round.round_number,
        'status', v_round.status
      )
    END,
    'rounds', v_rounds,
    'players', v_players
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_display_state(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_display_state(text) TO authenticated;
