CREATE OR REPLACE FUNCTION public.reveal_current_round(p_round_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_game_id uuid;
  v_status text;
  v_ai_fallback boolean;
begin
  select r.game_id, r.status, r.ai_fallback
    into v_game_id, v_status, v_ai_fallback
  from public.rounds r
  where r.id = p_round_id
  for update;

  if v_game_id is null or not private.is_game_host(v_game_id) then
    raise exception 'Only the host can reveal this round';
  end if;
  if v_status <> 'active' then
    raise exception 'This round has already been revealed';
  end if;

  if exists (
    select 1 from public.answers a
    where a.round_id = p_round_id and not a.ai_evaluated
  ) then
    v_ai_fallback := true;
    update public.rounds set ai_fallback = true where id = p_round_id;
  end if;

  update public.answers a
  set score =
      case
        when s.release_year is not null
         and abs(a.timeline_position - s.release_year) <= 5
        then 5 - abs(a.timeline_position - s.release_year)
        else 0
      end
    + case
        when not v_ai_fallback and a.ai_evaluated
          then case when coalesce(a.ai_artist_correct, false) then 5 else 0 end
        else case when private.music_answer_matches(a.guessed_artist, s.artist, s.artist_aliases) then 5 else 0 end
      end
    + case
        when not v_ai_fallback and a.ai_evaluated
          then case when coalesce(a.ai_title_correct, false) then 5 else 0 end
        else case when private.music_answer_matches(a.guessed_title, s.title, s.title_aliases) then 5 else 0 end
      end
  from public.rounds r
  join public.songs s on s.id = r.song_id
  where r.id = p_round_id and a.round_id = r.id;

  update public.players p
  set score = p.score + a.score
  from public.answers a
  where a.round_id = p_round_id and p.id = a.player_id;

  update public.rounds
  set status = 'revealed', revealed_at = now()
  where id = p_round_id;

  return jsonb_build_object('status', 'revealed', 'ai_fallback', v_ai_fallback);
end;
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
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;

  select r.game_id, r.status, r.ai_fallback,
         s.release_year, s.artist, s.title, s.artist_aliases, s.title_aliases
  into v_game_id, v_round_status, v_round_ai_fallback,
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

  -- Match reveal_current_round: one unevaluated answer makes the whole round use fallback.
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
    'title_points', v_title_points
  );
end;
$function$;

-- Re-score already revealed rounds so existing totals are not mixed with the new 15-point scale.
UPDATE public.rounds r
SET ai_fallback = true
WHERE r.status = 'revealed'
  AND EXISTS (
    SELECT 1 FROM public.answers a
    WHERE a.round_id = r.id AND NOT a.ai_evaluated
  );

UPDATE public.answers a
SET score =
    CASE
      WHEN s.release_year IS NOT NULL
       AND abs(a.timeline_position - s.release_year) <= 5
      THEN 5 - abs(a.timeline_position - s.release_year)
      ELSE 0
    END
  + CASE
      WHEN NOT coalesce(r.ai_fallback, false) AND a.ai_evaluated
        THEN CASE WHEN coalesce(a.ai_artist_correct, false) THEN 5 ELSE 0 END
      ELSE CASE WHEN private.music_answer_matches(a.guessed_artist, s.artist, s.artist_aliases) THEN 5 ELSE 0 END
    END
  + CASE
      WHEN NOT coalesce(r.ai_fallback, false) AND a.ai_evaluated
        THEN CASE WHEN coalesce(a.ai_title_correct, false) THEN 5 ELSE 0 END
      ELSE CASE WHEN private.music_answer_matches(a.guessed_title, s.title, s.title_aliases) THEN 5 ELSE 0 END
    END
FROM public.rounds r
JOIN public.songs s ON s.id = r.song_id
WHERE a.round_id = r.id
  AND r.status = 'revealed';

UPDATE public.players p
SET score = coalesce((
  SELECT sum(a.score)
  FROM public.answers a
  JOIN public.rounds r ON r.id = a.round_id
  WHERE a.player_id = p.id AND r.status = 'revealed'
), 0);
