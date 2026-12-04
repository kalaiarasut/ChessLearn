-- 4-player (2v2) Bughouse support: dual linked boards (Team A = A1/B1-White + A2/B2-Black vs Team B = B1/B1-Black + B2/B2-White)
CREATE TABLE IF NOT EXISTS public.bughouse_matches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board1_match_id uuid REFERENCES public.matches(id) ON DELETE SET NULL,
  board2_match_id uuid REFERENCES public.matches(id) ON DELETE SET NULL,
  player_a1 uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  player_b1 uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  player_a2 uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  player_b2 uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  time_control text NOT NULL DEFAULT '5min',
  is_rated boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'in_progress', 'finished', 'abandoned', 'aborted')),
  winning_team text CHECK (winning_team IN ('A', 'B', 'draw')),
  win_reason text,
  ended_by_board integer CHECK (ended_by_board IN (1, 2)),
  ratings_applied boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bughouse_status_tc ON public.bughouse_matches (status, time_control, is_rated, created_at);

ALTER TABLE public.bughouse_matches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Bughouse matches are viewable by authenticated users" ON public.bughouse_matches;
CREATE POLICY "Bughouse matches are viewable by authenticated users"
  ON public.bughouse_matches
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "Bughouse participants can update their match" ON public.bughouse_matches;
CREATE POLICY "Bughouse participants can update their match"
  ON public.bughouse_matches
  FOR UPDATE
  TO authenticated
  USING (auth.uid() IN (player_a1, player_b1, player_a2, player_b2));

-- Enable Supabase Realtime on bughouse_matches
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.bughouse_matches;
EXCEPTION WHEN duplicate_object THEN
  NULL;
END $$;

-- Seat assignment helper shared by matchmaking queue and direct room-link joins:
-- Fills seats in balanced 2v2 order: A1 (Board1 W) -> B1 (Board1 B) -> A2 (Board2 B) -> B2 (Board2 W)
CREATE OR REPLACE FUNCTION public.assign_bughouse_seat(p_room_id uuid, p_user_id uuid)
RETURNS public.bughouse_matches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_room public.bughouse_matches;
  v_init_ms integer;
  v_b1_id uuid;
  v_b2_id uuid;
BEGIN
  SELECT * INTO v_room FROM public.bughouse_matches WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bughouse room not found';
  END IF;

  -- Already seated in this room
  IF p_user_id IN (v_room.player_a1, v_room.player_b1, v_room.player_a2, v_room.player_b2) THEN
    RETURN v_room;
  END IF;

  IF v_room.status != 'waiting' THEN
    RAISE EXCEPTION 'Bughouse room is no longer open';
  END IF;

  IF v_room.player_a1 IS NULL THEN
    UPDATE public.bughouse_matches SET player_a1 = p_user_id, updated_at = NOW() WHERE id = p_room_id RETURNING * INTO v_room;
  ELSIF v_room.player_b1 IS NULL THEN
    UPDATE public.bughouse_matches SET player_b1 = p_user_id, updated_at = NOW() WHERE id = p_room_id RETURNING * INTO v_room;
  ELSIF v_room.player_a2 IS NULL THEN
    UPDATE public.bughouse_matches SET player_a2 = p_user_id, updated_at = NOW() WHERE id = p_room_id RETURNING * INTO v_room;
  ELSIF v_room.player_b2 IS NULL THEN
    v_init_ms := public.parse_time_control_ms(v_room.time_control);

    INSERT INTO public.matches (
      white_player_id, black_player_id, status, time_control, variant, is_rated,
      white_time_ms, black_time_ms, last_move_at, pgn
    ) VALUES (
      v_room.player_a1, v_room.player_b1, 'in_progress', v_room.time_control, 'bughouse', v_room.is_rated,
      v_init_ms, v_init_ms, NOW(), '[Variant "bughouse"]\n\n'
    ) RETURNING id INTO v_b1_id;

    INSERT INTO public.matches (
      white_player_id, black_player_id, status, time_control, variant, is_rated,
      white_time_ms, black_time_ms, last_move_at, pgn
    ) VALUES (
      p_user_id, v_room.player_a2, 'in_progress', v_room.time_control, 'bughouse', v_room.is_rated,
      v_init_ms, v_init_ms, NOW(), '[Variant "bughouse"]\n\n'
    ) RETURNING id INTO v_b2_id;

    UPDATE public.bughouse_matches
    SET player_b2 = p_user_id,
        board1_match_id = v_b1_id,
        board2_match_id = v_b2_id,
        status = 'in_progress',
        updated_at = NOW()
    WHERE id = p_room_id
    RETURNING * INTO v_room;
  ELSE
    RAISE EXCEPTION 'Bughouse room is full';
  END IF;

  RETURN v_room;
END;
$$;

CREATE OR REPLACE FUNCTION public.join_bughouse_matchmaking(
  p_time_control text DEFAULT '5min',
  p_is_rated boolean DEFAULT true
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_tc text := COALESCE(NULLIF(btrim(p_time_control), ''), '5min');
  v_rated boolean := COALESCE(p_is_rated, true);
  v_existing_id uuid;
  v_room public.bughouse_matches;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Expire stale empty/old waiting rooms older than 10 minutes
  UPDATE public.bughouse_matches
  SET status = 'abandoned', updated_at = NOW()
  WHERE status = 'waiting'
    AND created_at < NOW() - INTERVAL '10 minutes';

  -- Remove caller from any previous waiting room where they are the sole player or leave their seat open
  UPDATE public.bughouse_matches
  SET player_a1 = CASE WHEN player_a1 = v_uid THEN NULL ELSE player_a1 END,
      player_b1 = CASE WHEN player_b1 = v_uid THEN NULL ELSE player_b1 END,
      player_a2 = CASE WHEN player_a2 = v_uid THEN NULL ELSE player_a2 END,
      player_b2 = CASE WHEN player_b2 = v_uid THEN NULL ELSE player_b2 END,
      updated_at = NOW()
  WHERE status = 'waiting'
    AND v_uid IN (player_a1, player_b1, player_a2, player_b2);

  UPDATE public.bughouse_matches
  SET status = 'abandoned', updated_at = NOW()
  WHERE status = 'waiting'
    AND player_a1 IS NULL AND player_b1 IS NULL AND player_a2 IS NULL AND player_b2 IS NULL;

  -- Find oldest waiting room matching time control and rated flag
  SELECT id INTO v_existing_id
  FROM public.bughouse_matches
  WHERE status = 'waiting'
    AND time_control = v_tc
    AND is_rated = v_rated
    AND created_at > NOW() - INTERVAL '10 minutes'
  ORDER BY created_at ASC
  LIMIT 1
  FOR UPDATE SKIP LOCKED;

  IF v_existing_id IS NOT NULL THEN
    v_room := public.assign_bughouse_seat(v_existing_id, v_uid);
    RETURN v_room.id;
  ELSE
    INSERT INTO public.bughouse_matches (player_a1, time_control, is_rated, status)
    VALUES (v_uid, v_tc, v_rated, 'waiting')
    RETURNING id INTO v_existing_id;
    RETURN v_existing_id;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.join_bughouse_room(p_room_id uuid)
RETURNS public.bughouse_matches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  RETURN public.assign_bughouse_seat(p_room_id, v_uid);
END;
$$;

CREATE OR REPLACE FUNCTION public.leave_bughouse_waiting(p_room_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RETURN;
  END IF;
  UPDATE public.bughouse_matches
  SET player_a1 = CASE WHEN player_a1 = v_uid THEN NULL ELSE player_a1 END,
      player_b1 = CASE WHEN player_b1 = v_uid THEN NULL ELSE player_b1 END,
      player_a2 = CASE WHEN player_a2 = v_uid THEN NULL ELSE player_a2 END,
      player_b2 = CASE WHEN player_b2 = v_uid THEN NULL ELSE player_b2 END,
      updated_at = NOW()
  WHERE id = p_room_id
    AND status = 'waiting';

  UPDATE public.bughouse_matches
  SET status = 'abandoned', updated_at = NOW()
  WHERE id = p_room_id
    AND status = 'waiting'
    AND player_a1 IS NULL AND player_b1 IS NULL AND player_a2 IS NULL AND player_b2 IS NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_bughouse_ratings(
  p_room_id uuid,
  p_a1_rating double precision, p_a1_rd double precision, p_a1_vol double precision,
  p_a2_rating double precision, p_a2_rd double precision, p_a2_vol double precision,
  p_b1_rating double precision, p_b1_rd double precision, p_b1_vol double precision,
  p_b2_rating double precision, p_b2_rd double precision, p_b2_vol double precision
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_room public.bughouse_matches;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_room
  FROM public.bughouse_matches
  WHERE id = p_room_id
    AND status IN ('finished', 'abandoned')
    AND ratings_applied = false
    AND v_uid IN (player_a1, player_b1, player_a2, player_b2)
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  UPDATE public.bughouse_matches SET ratings_applied = true WHERE id = p_room_id;

  UPDATE public.profiles SET rating = p_a1_rating, rd = p_a1_rd, volatility = p_a1_vol, updated_at = NOW() WHERE id = v_room.player_a1;
  UPDATE public.profiles SET rating = p_a2_rating, rd = p_a2_rd, volatility = p_a2_vol, updated_at = NOW() WHERE id = v_room.player_a2;
  UPDATE public.profiles SET rating = p_b1_rating, rd = p_b1_rd, volatility = p_b1_vol, updated_at = NOW() WHERE id = v_room.player_b1;
  UPDATE public.profiles SET rating = p_b2_rating, rd = p_b2_rd, volatility = p_b2_vol, updated_at = NOW() WHERE id = v_room.player_b2;

  RETURN true;
END;
$$;
