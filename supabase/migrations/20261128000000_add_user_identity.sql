-- Add Supabase Auth identity references without changing existing rows.
-- Existing games and players remain valid; their new identity columns are NULL
-- until they are recreated or explicitly associated with an authenticated user.

ALTER TABLE public.games
  ADD COLUMN IF NOT EXISTS host_id uuid
  REFERENCES auth.users (id) ON DELETE SET NULL;

ALTER TABLE public.players
  ADD COLUMN IF NOT EXISTS user_id uuid
  REFERENCES auth.users (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS games_host_id_idx
  ON public.games (host_id);

CREATE INDEX IF NOT EXISTS players_user_id_idx
  ON public.players (user_id);

COMMENT ON COLUMN public.games.host_id IS
  'Supabase Auth user ID of the host who owns this game. NULL for legacy games.';

COMMENT ON COLUMN public.players.user_id IS
  'Supabase Auth user ID associated with this player. NULL for legacy players.';
