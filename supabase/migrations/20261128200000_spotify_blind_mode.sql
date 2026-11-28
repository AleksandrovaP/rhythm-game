-- Spotify blind-playback experiment: the host also answers, then selects the
-- currently playing track only after every player has locked in an answer.

create or replace function public.submit_round_answer_spotify(
  p_round_id uuid,
  p_timeline_position integer,
  p_guessed_artist text,
  p_guessed_title text
)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_game_id uuid;
  v_player_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  select r.game_id into v_game_id
  from public.rounds r
  where r.id = p_round_id and r.status = 'active';

  if v_game_id is null then
    raise exception 'This round is not accepting answers';
  end if;

  if not private.is_game_host(v_game_id)
     and not private.is_game_member(v_game_id) then
    raise exception 'You are not a member of this room';
  end if;

  select p.id into v_player_id
  from public.players p
  where p.game_id = v_game_id and p.user_id = auth.uid();

  if v_player_id is null then
    raise exception 'You are not a player in this room';
  end if;

  if p_timeline_position < 1900 or p_timeline_position > 2100 then
    raise exception 'Choose a year between 1900 and 2100';
  end if;

  if length(coalesce(trim(p_guessed_artist), '')) > 120
     or length(coalesce(trim(p_guessed_title), '')) > 160 then
    raise exception 'Answer is too long';
  end if;

  insert into public.answers (
    round_id, player_id, timeline_position, guessed_year,
    guessed_artist, guessed_title
  )
  values (
    p_round_id, v_player_id, p_timeline_position, p_timeline_position,
    nullif(trim(p_guessed_artist), ''), nullif(trim(p_guessed_title), '')
  )
  on conflict (round_id, player_id) do update set
    timeline_position = excluded.timeline_position,
    guessed_year = excluded.guessed_year,
    guessed_artist = excluded.guessed_artist,
    guessed_title = excluded.guessed_title,
    submitted_at = now();
end;
$function$;

create or replace function public.get_room_players_spotify(p_game_id uuid)
returns table(id uuid, nickname text, score integer, joined_at timestamptz)
language plpgsql
stable
security definer
set search_path to ''
as $function$
begin
  if auth.uid() is null
     or (not private.is_game_host(p_game_id)
         and not private.is_game_member(p_game_id)) then
    raise exception 'You are not a member of this room';
  end if;

  return query
  select p.id, p.nickname, p.score, p.joined_at
  from public.players p
  where p.game_id = p_game_id
  order by p.joined_at asc;
end;
$function$;

create or replace function public.get_round_answer_status_spotify(p_round_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_game_id uuid;
  v_submitted integer;
  v_total integer;
begin
  select r.game_id into v_game_id
  from public.rounds r
  where r.id = p_round_id;

  if v_game_id is null or not private.is_game_host(v_game_id) then
    raise exception 'Only the host can view answer status';
  end if;

  select count(*)::integer into v_total
  from public.players p
  where p.game_id = v_game_id;

  select count(*)::integer into v_submitted
  from public.answers a
  where a.round_id = p_round_id;

  return jsonb_build_object('submitted', v_submitted, 'total', v_total);
end;
$function$;

create or replace function public.reveal_current_round_spotify(
  p_round_id uuid,
  p_song_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_game_id uuid;
  v_status text;
  v_total integer;
  v_submitted integer;
begin
  select r.game_id, r.status
  into v_game_id, v_status
  from public.rounds r
  where r.id = p_round_id
  for update;

  if v_game_id is null or not private.is_game_host(v_game_id) then
    raise exception 'Only the host can reveal this round';
  end if;

  if v_status <> 'active' then
    raise exception 'This round has already been revealed';
  end if;

  if not exists (select 1 from public.songs s where s.id = p_song_id) then
    raise exception 'Selected song was not found in the catalogue';
  end if;

  if exists (
    select 1
    from public.rounds r
    where r.game_id = v_game_id
      and r.id <> p_round_id
      and r.status = 'revealed'
      and r.song_id = p_song_id
  ) then
    raise exception 'This song was already used in this game';
  end if;

  select count(*)::integer into v_total
  from public.players p
  where p.game_id = v_game_id;

  select count(*)::integer into v_submitted
  from public.answers a
  where a.round_id = p_round_id;

  if v_total = 0 or v_submitted <> v_total then
    raise exception 'Every player must lock in an answer before revealing';
  end if;

  update public.rounds
  set song_id = p_song_id
  where id = p_round_id;

  update public.answers a
  set score =
    case when floor(a.timeline_position / 10.0) = floor(s.release_year / 10.0)
      then 2 else 0 end
    + case when a.timeline_position = s.release_year then 1 else 0 end
    + case when lower(trim(coalesce(a.guessed_artist, ''))) = lower(trim(s.artist))
      then 1 else 0 end
    + case when lower(trim(coalesce(a.guessed_title, ''))) = lower(trim(s.title))
      then 1 else 0 end
  from public.songs s
  where a.round_id = p_round_id and s.id = p_song_id;

  update public.players p
  set score = p.score + a.score
  from public.answers a
  where a.round_id = p_round_id and p.id = a.player_id;

  update public.rounds
  set status = 'revealed', revealed_at = now()
  where id = p_round_id;

  return jsonb_build_object('status', 'revealed');
end;
$function$;

grant execute on function public.submit_round_answer_spotify(uuid, integer, text, text) to authenticated;
grant execute on function public.get_room_players_spotify(uuid) to authenticated;
grant execute on function public.get_round_answer_status_spotify(uuid) to authenticated;
grant execute on function public.reveal_current_round_spotify(uuid, uuid) to authenticated;
