CREATE OR REPLACE FUNCTION public.create_game(p_nickname text, p_settings jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_room_code text;
  v_game_id uuid;
  v_player_id uuid;
  v_nickname text := btrim(coalesce(p_nickname, ''));
  v_settings jsonb := coalesce(p_settings, '{}'::jsonb);
  v_round_count integer;
  v_song_count integer;
  v_nouns text[] := ARRAY['пеперуда', 'лисица', 'видра', 'катерица', 'костенурка', 'калинка', 'пчела', 'русалка', 'ракета', 'планета', 'комета', 'звезда', 'мида', 'чайка', 'сова', 'мечка', 'жаба', 'лама', 'панда', 'коала', 'жираф', 'антилопа', 'газела', 'лястовица', 'капибара', 'фея', 'флейта', 'китара', 'камбана', 'въртележка', 'мозайка', 'искра', 'дъга', 'вълна', 'лодка', 'гора', 'поляна', 'круша', 'череша', 'ягода', 'праскова', 'боровинка', 'ябълка', 'малина', 'бисквита', 'торта', 'поничка', 'палачинка', 'песен', 'нота', 'мелодия', 'сирена', 'планина', 'река', 'пътека', 'звънка', 'светулка', 'пчеличка', 'капка', 'снежинка', 'раковина', 'звънче', 'камбанка'];
  v_allowed_genres text[] := ARRAY[
    'pop', 'rock', 'dance_rnb', 'hiphop_rap', 'disco', 'other',
    'bg_pop', 'bg_rock', 'bg_estrada', 'bg_pop_folk', 'bg_folk', 'bg_other'
  ];
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF length(v_nickname) < 1 OR length(v_nickname) > 24 THEN
    RAISE EXCEPTION 'Nickname must be between 1 and 24 characters';
  END IF;

  IF jsonb_typeof(v_settings) <> 'object' THEN
    RAISE EXCEPTION 'Invalid game settings';
  END IF;

  v_round_count := coalesce((v_settings->>'roundCount')::integer, 15);
  IF v_round_count NOT IN (10, 15, 20, 30) THEN
    RAISE EXCEPTION 'Invalid round count';
  END IF;

  IF jsonb_typeof(coalesce(v_settings->'decades', '[]'::jsonb)) <> 'array'
     OR jsonb_typeof(coalesce(v_settings->'genres', '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'Invalid decade or genre selection';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements_text(coalesce(v_settings->'genres', '[]'::jsonb)) AS g(value)
    WHERE NOT (g.value = ANY(v_allowed_genres))
  ) THEN
    RAISE EXCEPTION 'Invalid genre selection';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements_text(coalesce(v_settings->'decades', '[]'::jsonb)) AS d(value)
    WHERE d.value !~ '^(1970|1980|1990|2000|2010|2020)$'
  ) THEN
    RAISE EXCEPTION 'Invalid decade selection';
  END IF;

  v_settings := jsonb_build_object(
    'roundCount', v_round_count,
    'decades', coalesce(v_settings->'decades', '[]'::jsonb),
    'genres', coalesce(v_settings->'genres', '[]'::jsonb)
  );

  SELECT public.get_available_song_count(v_settings) INTO v_song_count;
  IF v_song_count < v_round_count THEN
    RAISE EXCEPTION 'Only % songs match these settings; % rounds were requested',
      v_song_count, v_round_count;
  END IF;

  LOOP
    v_room_code := upper(v_nouns[1 + floor(random() * array_length(v_nouns, 1))::integer]);
    PERFORM pg_advisory_xact_lock(hashtext(v_room_code));
    EXIT WHEN NOT EXISTS (
      SELECT 1 FROM public.games WHERE room_code = v_room_code
    );
  END LOOP;

  INSERT INTO public.games (room_code, status, host_id, settings)
  VALUES (v_room_code, 'waiting', v_user_id, v_settings)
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
$function$;
