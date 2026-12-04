-- Upgrade matches table for rated/casual, color preference, server clocks, and aborted state
ALTER TABLE public.matches DROP CONSTRAINT IF EXISTS matches_status_check;
ALTER TABLE public.matches
  ADD CONSTRAINT matches_status_check
  CHECK (status = ANY (ARRAY['waiting'::text, 'invite_only'::text, 'in_progress'::text, 'finished'::text, 'abandoned'::text, 'aborted'::text]));

ALTER TABLE public.matches
  ADD COLUMN IF NOT EXISTS is_rated boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS creator_color_pref text NOT NULL DEFAULT 'random',
  ADD COLUMN IF NOT EXISTS white_time_ms integer,
  ADD COLUMN IF NOT EXISTS black_time_ms integer,
  ADD COLUMN IF NOT EXISTS last_move_at timestamptz;

CREATE OR REPLACE FUNCTION public.parse_time_control_ms(p_tc text)
RETURNS integer
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_parts text[];
BEGIN
  IF p_tc IS NULL OR btrim(p_tc) = '' THEN
    RETURN 600000;
  END IF;
  IF p_tc ~ '^\d+min$' THEN
    RETURN (regexp_replace(p_tc, '\D', '', 'g')::integer) * 60000;
  END IF;
  IF p_tc ~ '^\d+\|\d+$' THEN
    v_parts := regexp_split_to_array(p_tc, '\|');
    RETURN (v_parts[1]::integer) * 60000;
  END IF;
  IF p_tc ~ '^\d+s$' THEN
    RETURN (regexp_replace(p_tc, '\D', '', 'g')::integer) * 1000;
  END IF;
  IF p_tc ~ '^\d+d$' THEN
    RETURN (regexp_replace(p_tc, '\D', '', 'g')::integer) * 86400000;
  END IF;
  RETURN 600000;
END;
$$;

CREATE OR REPLACE FUNCTION public.join_matchmaking(
  rating_tolerance double precision DEFAULT 150.0,
  p_time_control text DEFAULT '10min',
  p_variant text DEFAULT 'standard',
  p_is_rated boolean DEFAULT true,
  p_rating_min double precision DEFAULT NULL,
  p_rating_max double precision DEFAULT NULL,
  p_color_pref text DEFAULT 'random'
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  found_match RECORD;
  user_uid UUID;
  user_rating FLOAT;
  v_time_control TEXT := COALESCE(NULLIF(btrim(p_time_control), ''), '10min');
  v_variant TEXT := COALESCE(NULLIF(btrim(p_variant), ''), 'standard');
  v_is_rated BOOLEAN := COALESCE(p_is_rated, true);
  v_color_pref TEXT := CASE WHEN p_color_pref IN ('white', 'black', 'random') THEN p_color_pref ELSE 'random' END;
  v_init_ms INTEGER := public.parse_time_control_ms(v_time_control);
  v_min_rating FLOAT;
  v_max_rating FLOAT;
  v_creator_is_white BOOLEAN;
  v_new_id UUID;
BEGIN
  user_uid := auth.uid();
  IF user_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Expire stale waiting queue entries older than 5 minutes or owned by the caller
  UPDATE public.matches
  SET status = 'abandoned', updated_at = NOW()
  WHERE status = 'waiting'
    AND (white_player_id = user_uid OR black_player_id = user_uid OR created_at < NOW() - INTERVAL '5 minutes');

  SELECT rating INTO user_rating FROM public.profiles WHERE id = user_uid;
  IF user_rating IS NULL THEN
    RAISE EXCEPTION 'Profile not found';
  END IF;

  IF p_rating_min IS NOT NULL THEN
    v_min_rating := user_rating + p_rating_min;
  ELSE
    v_min_rating := user_rating - COALESCE(rating_tolerance, 150.0);
  END IF;

  IF p_rating_max IS NOT NULL THEN
    v_max_rating := user_rating + p_rating_max;
  ELSE
    v_max_rating := user_rating + COALESCE(rating_tolerance, 150.0);
  END IF;

  -- Find an open waiting match strictly matching time control, variant, rated flag, rating bounds, and color preference
  SELECT m.id, m.white_player_id, m.creator_color_pref
  INTO found_match
  FROM public.matches m
  JOIN public.profiles p ON p.id = m.white_player_id
  WHERE m.status = 'waiting'
    AND m.white_player_id != user_uid
    AND COALESCE(m.time_control, '10min') = v_time_control
    AND COALESCE(m.variant, 'standard') = v_variant
    AND COALESCE(m.is_rated, true) = v_is_rated
    AND m.created_at > NOW() - INTERVAL '5 minutes'
    AND (
      NOT v_is_rated
      OR (p.rating >= v_min_rating AND p.rating <= v_max_rating)
    )
    AND (
      v_color_pref = 'random'
      OR COALESCE(m.creator_color_pref, 'random') = 'random'
      OR m.creator_color_pref != v_color_pref
    )
  ORDER BY m.created_at ASC
  LIMIT 1
  FOR UPDATE SKIP LOCKED;

  IF found_match.id IS NOT NULL THEN
    IF found_match.creator_color_pref = 'white' THEN
      v_creator_is_white := true;
    ELSIF found_match.creator_color_pref = 'black' THEN
      v_creator_is_white := false;
    ELSIF v_color_pref = 'white' THEN
      v_creator_is_white := false;
    ELSIF v_color_pref = 'black' THEN
      v_creator_is_white := true;
    ELSE
      v_creator_is_white := (random() < 0.5);
    END IF;

    UPDATE public.matches
    SET status = 'in_progress',
        white_player_id = CASE WHEN v_creator_is_white THEN found_match.white_player_id ELSE user_uid END,
        black_player_id = CASE WHEN v_creator_is_white THEN user_uid ELSE found_match.white_player_id END,
        white_time_ms = v_init_ms,
        black_time_ms = v_init_ms,
        last_move_at = NOW(),
        updated_at = NOW()
    WHERE id = found_match.id;

    RETURN found_match.id;
  ELSE
    INSERT INTO public.matches (
      white_player_id,
      status,
      time_control,
      variant,
      is_rated,
      creator_color_pref,
      white_time_ms,
      black_time_ms
    )
    VALUES (
      user_uid,
      'waiting',
      v_time_control,
      v_variant,
      v_is_rated,
      v_color_pref,
      v_init_ms,
      v_init_ms
    )
    RETURNING id INTO v_new_id;

    RETURN v_new_id;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.join_invite_match(match_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  user_uid UUID;
  v_match RECORD;
  v_creator_is_white BOOLEAN;
  v_init_ms INTEGER;
BEGIN
  user_uid := auth.uid();
  IF user_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT id, white_player_id, time_control, creator_color_pref
  INTO v_match
  FROM public.matches
  WHERE id = match_id
    AND status = 'invite_only'
    AND white_player_id != user_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Match not found or not available to join';
  END IF;

  v_init_ms := public.parse_time_control_ms(v_match.time_control);

  IF v_match.creator_color_pref = 'white' THEN
    v_creator_is_white := true;
  ELSIF v_match.creator_color_pref = 'black' THEN
    v_creator_is_white := false;
  ELSE
    v_creator_is_white := (random() < 0.5);
  END IF;

  UPDATE public.matches
  SET status = 'in_progress',
      white_player_id = CASE WHEN v_creator_is_white THEN v_match.white_player_id ELSE user_uid END,
      black_player_id = CASE WHEN v_creator_is_white THEN user_uid ELSE v_match.white_player_id END,
      white_time_ms = v_init_ms,
      black_time_ms = v_init_ms,
      last_move_at = NOW(),
      updated_at = NOW()
  WHERE id = match_id;
END;
$$;
