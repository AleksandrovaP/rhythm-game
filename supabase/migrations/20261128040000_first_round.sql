-- Seed a small starter catalogue and create the first synchronized round.
INSERT INTO public.songs (title, artist, release_year, language, genre, difficulty, spotify_url)
SELECT v.title, v.artist, v.release_year, v.language, v.genre, 'medium', v.spotify_url
FROM (VALUES
  ('Like a Prayer', 'Madonna', 1989, 'English', 'Pop', 'https://open.spotify.com/search/Like%20a%20Prayer%20Madonna'),
  ('I Want to Break Free', 'Queen', 1984, 'English', 'Rock', 'https://open.spotify.com/search/I%20Want%20to%20Break%20Free%20Queen'),
  ('Обичам те дотук', 'ФСБ', 1987, 'Български', 'Рок', 'https://open.spotify.com/search/ФСБ%20Обичам%20те%20дотук'),
  ('…Baby One More Time', 'Britney Spears', 1998, 'English', 'Pop', 'https://open.spotify.com/search/Baby%20One%20More%20Time%20Britney%20Spears'),
  ('Моя страна, моя България', 'Емил Димитров', 1970, 'Български', 'Поп', 'https://open.spotify.com/search/Моя%20страна%20моя%20България'),
  ('Rolling in the Deep', 'Adele', 2010, 'English', 'Pop', 'https://open.spotify.com/search/Rolling%20in%20the%20Deep%20Adele'),
  ('Две следи', 'Щурците', 1982, 'Български', 'Рок', 'https://open.spotify.com/search/Щурците%20Две%20следи'),
  ('Get Lucky', 'Daft Punk feat. Pharrell Williams', 2013, 'English', 'Disco', 'https://open.spotify.com/search/Get%20Lucky%20Daft%20Punk')
) AS v(title, artist, release_year, language, genre, spotify_url)
WHERE NOT EXISTS (
  SELECT 1 FROM public.songs s WHERE s.title = v.title AND s.artist = v.artist
);

CREATE OR REPLACE FUNCTION public.create_first_round(p_game_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_round_id uuid;
  v_round_number integer;
  v_song record;
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_game_host(p_game_id) THEN
    RAISE EXCEPTION 'Only the host can create a round';
  END IF;

  PERFORM 1 FROM public.games
  WHERE id = p_game_id AND status = 'playing'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Game is not active';
  END IF;

  IF EXISTS (SELECT 1 FROM public.rounds WHERE game_id = p_game_id) THEN
    RAISE EXCEPTION 'A round has already been created for this game';
  END IF;

  SELECT s.id, s.title, s.artist, s.release_year, s.spotify_url
  INTO v_song
  FROM public.songs s
  ORDER BY random()
  LIMIT 1;

  IF v_song.id IS NULL THEN
    RAISE EXCEPTION 'Song catalogue is empty';
  END IF;

  v_round_number := 1;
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

  SELECT CASE WHEN v_is_host THEN
    jsonb_build_object(
      'round_id', r.id,
      'round_number', r.round_number,
      'status', r.status,
      'song_title', s.title,
      'song_artist', s.artist,
      'release_year', s.release_year,
      'spotify_url', s.spotify_url
    )
  ELSE
    jsonb_build_object(
      'round_id', r.id,
      'round_number', r.round_number,
      'status', r.status
    )
  END
  INTO v_result
  FROM public.games g
  JOIN public.rounds r ON r.id = g.current_round_id
  JOIN public.songs s ON s.id = r.song_id
  WHERE g.id = p_game_id;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.create_first_round(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_current_round(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_first_round(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_current_round(uuid) TO authenticated;
