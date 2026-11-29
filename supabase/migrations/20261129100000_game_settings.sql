-- Host-configurable round count, decade and genre filters.
-- Commit only: this migration is intentionally not applied to the shared Supabase database.

CREATE OR REPLACE FUNCTION private.song_matches_game_settings(
  p_language text, p_genre text, p_release_year integer, p_settings jsonb
)
RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = ''
AS $$
DECLARE
  v_decades jsonb := coalesce(p_settings->'decades', '[]'::jsonb);
  v_genres jsonb := coalesce(p_settings->'genres', '[]'::jsonb);
  v_genre_category text;
  v_bg_category text;
  v_is_bulgarian boolean := lower(coalesce(p_language, '')) = 'български';
  v_genre_selected boolean;
  v_bg_selected boolean;
BEGIN
  IF jsonb_typeof(v_decades) <> 'array' OR jsonb_typeof(v_genres) <> 'array' THEN RETURN false; END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements_text(v_decades) d(value)
    WHERE d.value !~ '^(1970|1980|1990|2000|2010|2020)
    p_release_year IS NULL OR NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements_text(v_decades) d(value)
      WHERE d.value::integer = (p_release_year / 10) * 10
    )
  ) THEN RETURN false; END IF;

  v_genre_category := CASE lower(coalesce(p_genre, ''))
    WHEN 'pop' THEN 'pop' WHEN 'dance-pop' THEN 'pop' WHEN 'indie pop' THEN 'pop'
    WHEN 'pop rock' THEN 'pop' WHEN 'country pop' THEN 'pop'
    WHEN 'rock' THEN 'rock' WHEN 'рок' THEN 'rock' WHEN 'alternative' THEN 'rock'
    WHEN 'alternative rock' THEN 'rock' WHEN 'алтернативен рок' THEN 'rock'
    WHEN 'indie rock' THEN 'rock' WHEN 'punk rock' THEN 'rock' WHEN 'pop punk' THEN 'rock'
    WHEN 'grunge' THEN 'rock' WHEN 'nu metal' THEN 'rock' WHEN 'alternative metal' THEN 'rock'
    WHEN 'britpop' THEN 'rock' WHEN 'folk rock' THEN 'rock' WHEN 'поп рок' THEN 'rock'
    WHEN 'dance' THEN 'dance_rnb' WHEN 'dancehall pop' THEN 'dance_rnb' WHEN 'edm' THEN 'dance_rnb'
    WHEN 'house' THEN 'dance_rnb' WHEN 'r&b' THEN 'dance_rnb' WHEN 'soul' THEN 'dance_rnb'
    WHEN 'соул' THEN 'dance_rnb' WHEN 'funk' THEN 'dance_rnb' WHEN 'synth-pop' THEN 'dance_rnb'
    WHEN 'hip-hop' THEN 'hiphop_rap' WHEN 'country rap' THEN 'hiphop_rap'
    WHEN 'disco' THEN 'disco' WHEN 'eurodisco' THEN 'disco'
    ELSE 'other'
  END;
  -- International genre selections intentionally do not implicitly include Bulgarian tracks;
  -- Bulgarian music is selected through its dedicated subcategories below.
  v_genre_selected := NOT v_is_bulgarian AND (jsonb_array_length(v_genres) = 0 OR v_genres ? v_genre_category);

  v_bg_category := CASE
    WHEN NOT v_is_bulgarian THEN NULL
    WHEN lower(coalesce(p_genre, '')) = 'естрада' THEN 'bg_estrada'
    WHEN lower(coalesce(p_genre, '')) = 'поп-фолк' THEN 'bg_pop_folk'
    WHEN lower(coalesce(p_genre, '')) IN ('народна музика', 'фолклор') THEN 'bg_folk'
    WHEN lower(coalesce(p_genre, '')) IN ('рок', 'алтернативен рок') THEN 'bg_rock'
    WHEN lower(coalesce(p_genre, '')) IN ('поп', 'поп рок') THEN 'bg_pop'
    ELSE 'bg_other'
  END;
  v_bg_selected := v_is_bulgarian AND v_bg_category IS NOT NULL AND v_genres ? v_bg_category;

  IF jsonb_array_length(v_genres) = 0 THEN RETURN true; END IF;
  RETURN v_genre_selected OR v_bg_selected;
END;
$;
REVOKE ALL ON FUNCTION private.song_matches_game_settings(text,text,integer,jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_available_song_count(p_settings jsonb DEFAULT '{}'::jsonb)
RETURNS integer LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  RETURN (
    SELECT count(*)::integer FROM public.songs s
    WHERE s.is_active IS TRUE
      AND private.song_matches_game_settings(s.language, s.genre, s.release_year, coalesce(p_settings, '{}'::jsonb))
  );
END;
$;
REVOKE ALL ON FUNCTION public.get_available_song_count(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_available_song_count(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_game(p_nickname text, p_settings jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_room_code text;
  v_game_id uuid;
  v_player_id uuid;
  v_nickname text := btrim(coalesce(p_nickname, ''));
  v_settings jsonb := coalesce(p_settings, '{}'::jsonb);
  v_round_count integer;
  v_song_count integer;
  v_allowed_genres text[] := ARRAY['pop','rock','dance_rnb','hiphop_rap','disco','other','bg_pop','bg_rock','bg_estrada','bg_pop_folk','bg_folk','bg_other'];
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF length(v_nickname) < 1 OR length(v_nickname) > 24 THEN RAISE EXCEPTION 'Nickname must be between 1 and 24 characters'; END IF;
  IF jsonb_typeof(v_settings) <> 'object' THEN RAISE EXCEPTION 'Invalid game settings'; END IF;
  v_round_count := coalesce((v_settings->>'roundCount')::integer, 15);
  IF v_round_count NOT IN (10,15,20,30) THEN RAISE EXCEPTION 'Invalid round count'; END IF;
  IF jsonb_typeof(coalesce(v_settings->'decades','[]'::jsonb)) <> 'array'
     OR jsonb_typeof(coalesce(v_settings->'genres','[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'Invalid decade or genre selection';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(v_settings->'genres','[]'::jsonb)) g(value) WHERE NOT (g.value = ANY(v_allowed_genres))) THEN
    RAISE EXCEPTION 'Invalid genre selection';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(v_settings->'decades','[]'::jsonb)) d(value) WHERE d.value !~ '^(1970|1980|1990|2000|2010|2020)$') THEN
    RAISE EXCEPTION 'Invalid decade selection';
  END IF;
  v_settings := jsonb_build_object('roundCount',v_round_count,'decades',coalesce(v_settings->'decades','[]'::jsonb),'genres',coalesce(v_settings->'genres','[]'::jsonb));
  SELECT public.get_available_song_count(v_settings) INTO v_song_count;
  IF v_song_count < v_round_count THEN RAISE EXCEPTION 'Only % songs match these settings; % rounds were requested', v_song_count, v_round_count; END IF;

  LOOP
    v_room_code := upper(substr(md5(random()::text || clock_timestamp()::text),1,6));
    PERFORM pg_advisory_xact_lock(hashtext(v_room_code));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.games WHERE room_code = v_room_code);
  END LOOP;
  INSERT INTO public.games (room_code,status,host_id,settings) VALUES (v_room_code,'waiting',v_user_id,v_settings) RETURNING id INTO v_game_id;
  INSERT INTO public.players (game_id,nickname,user_id) VALUES (v_game_id,v_nickname,v_user_id) RETURNING id INTO v_player_id;
  RETURN jsonb_build_object('game_id',v_game_id,'room_code',v_room_code,'player_id',v_player_id,'nickname',v_nickname,'role','host');
END;
$$;
REVOKE ALL ON FUNCTION public.create_game(text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_game(text,jsonb) TO authenticated;

-- Preserve compatibility with clients that still call create_game(text).
CREATE OR REPLACE FUNCTION public.create_game(p_nickname text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $ SELECT public.create_game(p_nickname, '{"roundCount":15,"decades":[],"genres":[]}'::jsonb); $;
REVOKE ALL ON FUNCTION public.create_game(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_game(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_first_round(p_game_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_round_id uuid; v_song record; v_settings jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_game_host(p_game_id) THEN RAISE EXCEPTION 'Only the host can create a round'; END IF;
  SELECT settings INTO v_settings FROM public.games WHERE id=p_game_id AND status='playing' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Game is not active'; END IF;
  IF EXISTS (SELECT 1 FROM public.rounds WHERE game_id=p_game_id) THEN RAISE EXCEPTION 'A round has already been created for this game'; END IF;
  SELECT s.id,s.title,s.artist,s.release_year,s.spotify_url INTO v_song
  FROM public.songs s WHERE s.is_active IS TRUE
    AND private.song_matches_game_settings(s.language,s.genre,s.release_year,coalesce(v_settings,'{}'::jsonb))
  ORDER BY random() LIMIT 1;
  IF v_song.id IS NULL THEN RAISE EXCEPTION 'No songs match the game settings'; END IF;
  INSERT INTO public.rounds (game_id,song_id,round_number,status) VALUES (p_game_id,v_song.id,1,'active') RETURNING id INTO v_round_id;
  UPDATE public.games SET current_round_id=v_round_id WHERE id=p_game_id;
  RETURN jsonb_build_object('round_id',v_round_id,'round_number',1,'status','active','song_title',v_song.title,'song_artist',v_song.artist,'release_year',v_song.release_year,'spotify_url',v_song.spotify_url);
END;
$$;

CREATE OR REPLACE FUNCTION public.create_next_round(p_game_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_previous_round public.rounds%ROWTYPE; v_song record; v_round_id uuid;
  v_round_number integer; v_round_limit integer; v_settings jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_game_host(p_game_id) THEN RAISE EXCEPTION 'Only the host can create the next round'; END IF;
  SELECT settings INTO v_settings FROM public.games WHERE id=p_game_id AND status='playing' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Game is not active'; END IF;
  SELECT * INTO v_previous_round FROM public.rounds WHERE game_id=p_game_id ORDER BY round_number DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND OR v_previous_round.status <> 'revealed' THEN RAISE EXCEPTION 'Reveal the current round before continuing'; END IF;
  IF v_previous_round.spotify_opened_at IS NULL THEN RAISE EXCEPTION 'Open the current song in Spotify before continuing'; END IF;
  v_round_limit := coalesce((v_settings->>'roundCount')::integer,15);
  v_round_number := v_previous_round.round_number + 1;
  IF v_round_number > v_round_limit THEN
    UPDATE public.games SET status='finished',current_round_id=NULL WHERE id=p_game_id;
    RETURN jsonb_build_object('status','finished','round_number',v_previous_round.round_number);
  END IF;
  SELECT s.id,s.title,s.artist,s.release_year,s.spotify_url INTO v_song
  FROM public.songs s
  WHERE s.is_active IS TRUE
    AND private.song_matches_game_settings(s.language,s.genre,s.release_year,coalesce(v_settings,'{}'::jsonb))
    AND NOT EXISTS (SELECT 1 FROM public.rounds r WHERE r.game_id=p_game_id AND r.song_id=s.id)
  ORDER BY random() LIMIT 1;
  IF v_song.id IS NULL THEN
    UPDATE public.games SET status='finished',current_round_id=NULL WHERE id=p_game_id;
    RETURN jsonb_build_object('status','finished','round_number',v_previous_round.round_number);
  END IF;
  INSERT INTO public.rounds (game_id,song_id,round_number,status) VALUES (p_game_id,v_song.id,v_round_number,'active') RETURNING id INTO v_round_id;
  UPDATE public.games SET current_round_id=v_round_id WHERE id=p_game_id;
  RETURN jsonb_build_object('round_id',v_round_id,'round_number',v_round_number,'status','active','song_title',v_song.title,'song_artist',v_song.artist,'release_year',v_song.release_year,'spotify_url',v_song.spotify_url);
END;
$$;
REVOKE ALL ON FUNCTION public.create_first_round(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_first_round(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.create_next_round(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_next_round(uuid) TO authenticated;

  ) THEN RETURN false; END IF;
  IF jsonb_array_length(v_decades) > 0 AND (
    p_release_year IS NULL OR NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements_text(v_decades) d(value)
      WHERE d.value::integer = (p_release_year / 10) * 10
    )
  ) THEN RETURN false; END IF;

  v_genre_category := CASE lower(coalesce(p_genre, ''))
    WHEN 'pop' THEN 'pop' WHEN 'dance-pop' THEN 'pop' WHEN 'indie pop' THEN 'pop'
    WHEN 'pop rock' THEN 'pop' WHEN 'country pop' THEN 'pop'
    WHEN 'rock' THEN 'rock' WHEN 'рок' THEN 'rock' WHEN 'alternative' THEN 'rock'
    WHEN 'alternative rock' THEN 'rock' WHEN 'алтернативен рок' THEN 'rock'
    WHEN 'indie rock' THEN 'rock' WHEN 'punk rock' THEN 'rock' WHEN 'pop punk' THEN 'rock'
    WHEN 'grunge' THEN 'rock' WHEN 'nu metal' THEN 'rock' WHEN 'alternative metal' THEN 'rock'
    WHEN 'britpop' THEN 'rock' WHEN 'folk rock' THEN 'rock' WHEN 'поп рок' THEN 'rock'
    WHEN 'dance' THEN 'dance_rnb' WHEN 'dancehall pop' THEN 'dance_rnb' WHEN 'edm' THEN 'dance_rnb'
    WHEN 'house' THEN 'dance_rnb' WHEN 'r&b' THEN 'dance_rnb' WHEN 'soul' THEN 'dance_rnb'
    WHEN 'соул' THEN 'dance_rnb' WHEN 'funk' THEN 'dance_rnb' WHEN 'synth-pop' THEN 'dance_rnb'
    WHEN 'hip-hop' THEN 'hiphop_rap' WHEN 'country rap' THEN 'hiphop_rap'
    WHEN 'disco' THEN 'disco' WHEN 'eurodisco' THEN 'disco'
    ELSE 'other'
  END;
  -- International genre selections intentionally do not implicitly include Bulgarian tracks;
  -- Bulgarian music is selected through its dedicated subcategories below.
  v_genre_selected := NOT v_is_bulgarian AND (jsonb_array_length(v_genres) = 0 OR v_genres ? v_genre_category);

  v_bg_category := CASE
    WHEN NOT v_is_bulgarian THEN NULL
    WHEN lower(coalesce(p_genre, '')) = 'естрада' THEN 'bg_estrada'
    WHEN lower(coalesce(p_genre, '')) = 'поп-фолк' THEN 'bg_pop_folk'
    WHEN lower(coalesce(p_genre, '')) IN ('народна музика', 'фолклор') THEN 'bg_folk'
    WHEN lower(coalesce(p_genre, '')) IN ('рок', 'алтернативен рок') THEN 'bg_rock'
    WHEN lower(coalesce(p_genre, '')) IN ('поп', 'поп рок') THEN 'bg_pop'
    ELSE 'bg_other'
  END;
  v_bg_selected := v_is_bulgarian AND v_bg_category IS NOT NULL AND v_genres ? v_bg_category;

  IF jsonb_array_length(v_genres) = 0 THEN RETURN true; END IF;
  RETURN v_genre_selected OR v_bg_selected;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_available_song_count(p_settings jsonb DEFAULT '{}'::jsonb)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT count(*)::integer FROM public.songs s
  WHERE s.is_active IS TRUE
    AND private.song_matches_game_settings(s.language, s.genre, s.release_year, coalesce(p_settings, '{}'::jsonb));
$$;
REVOKE ALL ON FUNCTION public.get_available_song_count(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_available_song_count(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_game(p_nickname text, p_settings jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_room_code text;
  v_game_id uuid;
  v_player_id uuid;
  v_nickname text := btrim(coalesce(p_nickname, ''));
  v_settings jsonb := coalesce(p_settings, '{}'::jsonb);
  v_round_count integer;
  v_song_count integer;
  v_allowed_genres text[] := ARRAY['pop','rock','dance_rnb','hiphop_rap','disco','other','bg_pop','bg_rock','bg_estrada','bg_pop_folk','bg_folk','bg_other'];
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF length(v_nickname) < 1 OR length(v_nickname) > 24 THEN RAISE EXCEPTION 'Nickname must be between 1 and 24 characters'; END IF;
  IF jsonb_typeof(v_settings) <> 'object' THEN RAISE EXCEPTION 'Invalid game settings'; END IF;
  v_round_count := coalesce((v_settings->>'roundCount')::integer, 15);
  IF v_round_count NOT IN (10,15,20,30) THEN RAISE EXCEPTION 'Invalid round count'; END IF;
  IF jsonb_typeof(coalesce(v_settings->'decades','[]'::jsonb)) <> 'array'
     OR jsonb_typeof(coalesce(v_settings->'genres','[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'Invalid decade or genre selection';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(v_settings->'genres','[]'::jsonb)) g(value) WHERE NOT (g.value = ANY(v_allowed_genres))) THEN
    RAISE EXCEPTION 'Invalid genre selection';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(v_settings->'decades','[]'::jsonb)) d(value) WHERE d.value !~ '^(1970|1980|1990|2000|2010|2020)$') THEN
    RAISE EXCEPTION 'Invalid decade selection';
  END IF;
  v_settings := jsonb_build_object('roundCount',v_round_count,'decades',coalesce(v_settings->'decades','[]'::jsonb),'genres',coalesce(v_settings->'genres','[]'::jsonb));
  SELECT public.get_available_song_count(v_settings) INTO v_song_count;
  IF v_song_count < v_round_count THEN RAISE EXCEPTION 'Only % songs match these settings; % rounds were requested', v_song_count, v_round_count; END IF;

  LOOP
    v_room_code := upper(substr(md5(random()::text || clock_timestamp()::text),1,6));
    PERFORM pg_advisory_xact_lock(hashtext(v_room_code));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.games WHERE room_code = v_room_code);
  END LOOP;
  INSERT INTO public.games (room_code,status,host_id,settings) VALUES (v_room_code,'waiting',v_user_id,v_settings) RETURNING id INTO v_game_id;
  INSERT INTO public.players (game_id,nickname,user_id) VALUES (v_game_id,v_nickname,v_user_id) RETURNING id INTO v_player_id;
  RETURN jsonb_build_object('game_id',v_game_id,'room_code',v_room_code,'player_id',v_player_id,'nickname',v_nickname,'role','host');
END;
$$;
REVOKE ALL ON FUNCTION public.create_game(text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_game(text,jsonb) TO authenticated;

-- Preserve compatibility with clients that still call create_game(text).
CREATE OR REPLACE FUNCTION public.create_game(p_nickname text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$ SELECT public.create_game(p_nickname, '{"roundCount":15,"decades":[],"genres":[]}'::jsonb); $$;

CREATE OR REPLACE FUNCTION public.create_first_round(p_game_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_round_id uuid; v_song record; v_settings jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_game_host(p_game_id) THEN RAISE EXCEPTION 'Only the host can create a round'; END IF;
  SELECT settings INTO v_settings FROM public.games WHERE id=p_game_id AND status='playing' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Game is not active'; END IF;
  IF EXISTS (SELECT 1 FROM public.rounds WHERE game_id=p_game_id) THEN RAISE EXCEPTION 'A round has already been created for this game'; END IF;
  SELECT s.id,s.title,s.artist,s.release_year,s.spotify_url INTO v_song
  FROM public.songs s WHERE s.is_active IS TRUE
    AND private.song_matches_game_settings(s.language,s.genre,s.release_year,coalesce(v_settings,'{}'::jsonb))
  ORDER BY random() LIMIT 1;
  IF v_song.id IS NULL THEN RAISE EXCEPTION 'No songs match the game settings'; END IF;
  INSERT INTO public.rounds (game_id,song_id,round_number,status) VALUES (p_game_id,v_song.id,1,'active') RETURNING id INTO v_round_id;
  UPDATE public.games SET current_round_id=v_round_id WHERE id=p_game_id;
  RETURN jsonb_build_object('round_id',v_round_id,'round_number',1,'status','active','song_title',v_song.title,'song_artist',v_song.artist,'release_year',v_song.release_year,'spotify_url',v_song.spotify_url);
END;
$$;

CREATE OR REPLACE FUNCTION public.create_next_round(p_game_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_previous_round public.rounds%ROWTYPE; v_song record; v_round_id uuid;
  v_round_number integer; v_round_limit integer; v_settings jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_game_host(p_game_id) THEN RAISE EXCEPTION 'Only the host can create the next round'; END IF;
  SELECT settings INTO v_settings FROM public.games WHERE id=p_game_id AND status='playing' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Game is not active'; END IF;
  SELECT * INTO v_previous_round FROM public.rounds WHERE game_id=p_game_id ORDER BY round_number DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND OR v_previous_round.status <> 'revealed' THEN RAISE EXCEPTION 'Reveal the current round before continuing'; END IF;
  IF v_previous_round.spotify_opened_at IS NULL THEN RAISE EXCEPTION 'Open the current song in Spotify before continuing'; END IF;
  v_round_limit := coalesce((v_settings->>'roundCount')::integer,15);
  v_round_number := v_previous_round.round_number + 1;
  IF v_round_number > v_round_limit THEN
    UPDATE public.games SET status='finished',current_round_id=NULL WHERE id=p_game_id;
    RETURN jsonb_build_object('status','finished','round_number',v_previous_round.round_number);
  END IF;
  SELECT s.id,s.title,s.artist,s.release_year,s.spotify_url INTO v_song
  FROM public.songs s
  WHERE s.is_active IS TRUE
    AND private.song_matches_game_settings(s.language,s.genre,s.release_year,coalesce(v_settings,'{}'::jsonb))
    AND NOT EXISTS (SELECT 1 FROM public.rounds r WHERE r.game_id=p_game_id AND r.song_id=s.id)
  ORDER BY random() LIMIT 1;
  IF v_song.id IS NULL THEN
    UPDATE public.games SET status='finished',current_round_id=NULL WHERE id=p_game_id;
    RETURN jsonb_build_object('status','finished','round_number',v_previous_round.round_number);
  END IF;
  INSERT INTO public.rounds (game_id,song_id,round_number,status) VALUES (p_game_id,v_song.id,v_round_number,'active') RETURNING id INTO v_round_id;
  UPDATE public.games SET current_round_id=v_round_id WHERE id=p_game_id;
  RETURN jsonb_build_object('round_id',v_round_id,'round_number',v_round_number,'status','active','song_title',v_song.title,'song_artist',v_song.artist,'release_year',v_song.release_year,'spotify_url',v_song.spotify_url);
END;
$$;
REVOKE ALL ON FUNCTION public.create_first_round(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_first_round(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.create_next_round(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_next_round(uuid) TO authenticated;
