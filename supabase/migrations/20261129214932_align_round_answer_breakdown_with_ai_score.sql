CREATE OR REPLACE FUNCTION public.get_my_round_answer(p_round_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_game_id uuid; v_round_status text; v_player_id uuid;
  v_answer public.answers%rowtype;
  v_release_year integer; v_song_artist text; v_song_title text;
  v_artist_aliases text[]; v_title_aliases text[];
  v_year_range_points integer; v_exact_year_points integer;
  v_artist_points integer; v_title_points integer;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;

  select r.game_id, r.status, s.release_year, s.artist, s.title, s.artist_aliases, s.title_aliases
  into v_game_id, v_round_status, v_release_year, v_song_artist, v_song_title, v_artist_aliases, v_title_aliases
  from public.rounds r join public.songs s on s.id = r.song_id where r.id = p_round_id;

  if v_game_id is null or not private.is_game_member(v_game_id) then
    raise exception 'You are not a member of this room';
  end if;

  select p.id into v_player_id from public.players p
  where p.game_id = v_game_id and p.user_id = auth.uid();

  if v_player_id is null then return jsonb_build_object('submitted', false); end if;

  select a.* into v_answer from public.answers a
  where a.round_id = p_round_id and a.player_id = v_player_id;
  if not found then return jsonb_build_object('submitted', false); end if;

  if v_round_status <> 'revealed' then
    return jsonb_build_object('submitted', true,
      'timeline_position', v_answer.timeline_position,
      'guessed_artist', v_answer.guessed_artist,
      'guessed_title', v_answer.guessed_title);
  end if;

  v_year_range_points := case when abs(v_answer.timeline_position - v_release_year) <= 5 then 1 else 0 end;
  v_exact_year_points := case when v_answer.timeline_position = v_release_year then 1 else 0 end;

  if coalesce(v_answer.ai_evaluated, false) then
    v_artist_points := case when coalesce(v_answer.ai_artist_correct, false) then 1 else 0 end;
    v_title_points := case when coalesce(v_answer.ai_title_correct, false) then 1 else 0 end;
  else
    v_artist_points := case when private.music_answer_matches(v_answer.guessed_artist, v_song_artist, v_artist_aliases) then 1 else 0 end;
    v_title_points := case when private.music_answer_matches(v_answer.guessed_title, v_song_title, v_title_aliases) then 1 else 0 end;
  end if;

  return jsonb_build_object(
    'submitted', true,
    'timeline_position', v_answer.timeline_position,
    'guessed_artist', v_answer.guessed_artist,
    'guessed_title', v_answer.guessed_title,
    'score', v_answer.score,
    'year_range_points', v_year_range_points,
    'exact_year_points', v_exact_year_points,
    'artist_points', v_artist_points,
    'title_points', v_title_points
  );
end;
$function$;
