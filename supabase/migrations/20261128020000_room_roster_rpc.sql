-- Return only the public lobby roster fields to authenticated members.
CREATE OR REPLACE FUNCTION public.get_room_players(p_game_id uuid)
RETURNS TABLE (
  id uuid,
  nickname text,
  score integer,
  joined_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL
     OR NOT private.is_game_host(p_game_id)
        AND NOT private.is_game_member(p_game_id) THEN
    RAISE EXCEPTION 'You are not a member of this room';
  END IF;

  RETURN QUERY
  SELECT p.id, p.nickname, p.score, p.joined_at
  FROM public.players p
  WHERE p.game_id = p_game_id
  ORDER BY p.joined_at ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_room_players(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_room_players(uuid) TO authenticated;
