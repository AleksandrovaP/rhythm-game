-- Allow the room host to start a waiting game and let room members read its status.
CREATE OR REPLACE FUNCTION public.start_game(p_game_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_status text;
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_game_host(p_game_id) THEN
    RAISE EXCEPTION 'Only the host can start this game';
  END IF;

  UPDATE public.games
  SET status = 'playing'
  WHERE id = p_game_id AND status = 'waiting'
  RETURNING status INTO v_status;

  IF v_status IS NULL THEN
    RAISE EXCEPTION 'Game was not found or has already started';
  END IF;

  RETURN v_status;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_game_status(p_game_id uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_status text;
BEGIN
  IF auth.uid() IS NULL
     OR (NOT private.is_game_host(p_game_id)
         AND NOT private.is_game_member(p_game_id)) THEN
    RAISE EXCEPTION 'You are not a member of this room';
  END IF;

  SELECT g.status INTO v_status
  FROM public.games g
  WHERE g.id = p_game_id;

  IF v_status IS NULL THEN
    RAISE EXCEPTION 'Game not found';
  END IF;

  RETURN v_status;
END;
$$;

REVOKE ALL ON FUNCTION public.start_game(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_game_status(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.start_game(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_game_status(uuid) TO authenticated;
