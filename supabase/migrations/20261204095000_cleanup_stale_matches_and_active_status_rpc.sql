-- Mark abandoned any stale non-finished matches older than 30 minutes
UPDATE public.matches
SET status = 'abandoned', updated_at = NOW()
WHERE status IN ('in_progress', 'waiting', 'invite_only')
  AND updated_at < NOW() - INTERVAL '30 minutes';

-- Safely check whether given user IDs are currently in an active in_progress match (bypasses RLS without exposing match details)
CREATE OR REPLACE FUNCTION public.get_players_in_active_game(p_user_ids uuid[])
RETURNS TABLE(user_id uuid, in_game boolean)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u_id AS user_id,
         EXISTS (
           SELECT 1
           FROM public.matches m
           WHERE m.status = 'in_progress'
             AND m.updated_at > NOW() - INTERVAL '15 minutes'
             AND (m.white_player_id = u_id OR m.black_player_id = u_id)
         ) AS in_game
  FROM unnest(p_user_ids) AS u_id;
$$;

REVOKE ALL ON FUNCTION public.get_players_in_active_game(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_players_in_active_game(uuid[]) TO authenticated;
