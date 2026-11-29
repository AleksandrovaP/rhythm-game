CREATE OR REPLACE FUNCTION public.get_display_state(p_room_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_game public.games%ROWTYPE;
  v_round record;
  v_players jsonb;
  v_rounds jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  SELECT * INTO v_game FROM public.games
  WHERE room_code = upper(btrim(coalesce(p_room_code, '')));
  IF NOT FOUND THEN RAISE EXCEPTION 'Room not found'; END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('round_number', r.round_number) ORDER BY r.round_number), '[]'::jsonb)
  INTO v_rounds FROM public.rounds r
  WHERE r.game_id = v_game.id AND r.status = 'revealed';

  SELECT r.id, r.round_number, r.status, s.title, s.artist, s.release_year, s.spotify_url
  INTO v_round FROM public.rounds r JOIN public.songs s ON s.id = r.song_id
  WHERE r.id = v_game.current_round_id;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'nickname', p.nickname, 'score', p.score,
    'submitted', CASE WHEN v_round.id IS NOT NULL AND v_round.status = 'active' THEN EXISTS (
      SELECT 1 FROM public.answers a WHERE a.round_id = v_round.id AND a.player_id = p.id
    ) ELSE false END,
    'current_round_answer', CASE
      WHEN v_round.id IS NOT NULL AND v_round.status = 'revealed' THEN (
        SELECT jsonb_build_object(
          'artist', a.guessed_artist,
          'title', a.guessed_title,
          'year', a.timeline_position,
          'response_time_seconds', greatest(0, floor(extract(epoch from (a.submitted_at - r.started_at))))::integer
        )
        FROM public.answers a
        JOIN public.rounds r ON r.id = a.round_id
        WHERE a.round_id = v_round.id AND a.player_id = p.id
      )
      ELSE NULL
    END,
    'round_scores', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'round_number', r.round_number,
        'score', coalesce(a.score, 0),
        'response_time_seconds', CASE WHEN a.id IS NOT NULL
          THEN greatest(0, floor(extract(epoch from (a.submitted_at - r.started_at))))::integer
          ELSE NULL END
      ) ORDER BY r.round_number)
      FROM public.rounds r LEFT JOIN public.answers a ON a.round_id = r.id AND a.player_id = p.id
      WHERE r.game_id = v_game.id AND r.status = 'revealed'
    ), '[]'::jsonb)
  ) ORDER BY p.score DESC, p.joined_at ASC), '[]'::jsonb)
  INTO v_players FROM public.players p
  WHERE p.game_id = v_game.id
    AND p.user_id IS NOT NULL
    AND p.user_id IS DISTINCT FROM v_game.host_id;

  RETURN jsonb_build_object(
    'room_code', v_game.room_code, 'game_status', v_game.status,
    'round', CASE WHEN v_round.id IS NULL THEN NULL
      WHEN v_round.status = 'revealed' THEN jsonb_build_object(
        'round_number', v_round.round_number, 'status', v_round.status,
        'song_title', v_round.title, 'song_artist', v_round.artist,
        'release_year', v_round.release_year, 'spotify_url', v_round.spotify_url
      )
      ELSE jsonb_build_object('round_number', v_round.round_number, 'status', v_round.status)
    END,
    'rounds', v_rounds, 'players', v_players
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_my_round_answer(p_round_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_game_id uuid;
  v_round_status text;
  v_round_ai_fallback boolean;
  v_round_started_at timestamptz;
  v_player_id uuid;
  v_answer public.answers%rowtype;
  v_release_year integer;
  v_song_artist text;
  v_song_title text;
  v_artist_aliases text[];
  v_title_aliases text[];
  v_year_points integer;
  v_artist_points integer;
  v_title_points integer;
  v_response_time_seconds integer;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;

  select r.game_id, r.status, r.ai_fallback, r.started_at,
         s.release_year, s.artist, s.title, s.artist_aliases, s.title_aliases
  into v_game_id, v_round_status, v_round_ai_fallback, v_round_started_at,
       v_release_year, v_song_artist, v_song_title, v_artist_aliases, v_title_aliases
  from public.rounds r
  join public.songs s on s.id = r.song_id
  where r.id = p_round_id;

  if v_game_id is null or not private.is_game_member(v_game_id) then
    raise exception 'You are not a member of this room';
  end if;

  select p.id into v_player_id
  from public.players p
  where p.game_id = v_game_id and p.user_id = auth.uid();

  if v_player_id is null then
    return jsonb_build_object('submitted', false);
  end if;

  select a.* into v_answer
  from public.answers a
  where a.round_id = p_round_id and a.player_id = v_player_id;

  if not found then
    return jsonb_build_object('submitted', false);
  end if;

  if v_round_status <> 'revealed' then
    return jsonb_build_object(
      'submitted', true,
      'timeline_position', v_answer.timeline_position,
      'guessed_artist', v_answer.guessed_artist,
      'guessed_title', v_answer.guessed_title
    );
  end if;

  v_response_time_seconds := greatest(
    0, floor(extract(epoch from (v_answer.submitted_at - v_round_started_at)))
  )::integer;

  v_round_ai_fallback := coalesce(v_round_ai_fallback, false)
    or exists (
      select 1 from public.answers a
      where a.round_id = p_round_id and not a.ai_evaluated
    );

  v_year_points := case
    when v_release_year is not null
     and abs(v_answer.timeline_position - v_release_year) <= 5
    then 5 - abs(v_answer.timeline_position - v_release_year)
    else 0
  end;

  if not v_round_ai_fallback and coalesce(v_answer.ai_evaluated, false) then
    v_artist_points := case when coalesce(v_answer.ai_artist_correct, false) then 5 else 0 end;
    v_title_points := case when coalesce(v_answer.ai_title_correct, false) then 5 else 0 end;
  else
    v_artist_points := case
      when private.music_answer_matches(v_answer.guessed_artist, v_song_artist, v_artist_aliases) then 5 else 0
    end;
    v_title_points := case
      when private.music_answer_matches(v_answer.guessed_title, v_song_title, v_title_aliases) then 5 else 0
    end;
  end if;

  return jsonb_build_object(
    'submitted', true,
    'timeline_position', v_answer.timeline_position,
    'guessed_artist', v_answer.guessed_artist,
    'guessed_title', v_answer.guessed_title,
    'score', v_answer.score,
    'year_points', v_year_points,
    'artist_points', v_artist_points,
    'title_points', v_title_points,
    'response_time_seconds', v_response_time_seconds
  );
end;
$function$;
