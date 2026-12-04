-- Fix "Any" rating bounds in join_matchmaking to be truly unbounded & check mutual creator bounds
ALTER TABLE public.matches
  ADD COLUMN IF NOT EXISTS creator_rating_min double precision,
  ADD COLUMN IF NOT EXISTS creator_rating_max double precision;

CREATE OR REPLACE FUNCTION public.join_matchmaking(
  rating_tolerance double precision DEFAULT NULL,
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

  UPDATE public.matches
  SET status = 'abandoned', updated_at = NOW()
  WHERE status = 'waiting'
    AND (white_player_id = user_uid OR black_player_id = user_uid OR created_at < NOW() - INTERVAL '5 minutes');

  SELECT rating INTO user_rating FROM public.profiles WHERE id = user_uid;
  IF user_rating IS NULL THEN
    RAISE EXCEPTION 'Profile not found';
  END IF;

  IF NOT v_is_rated THEN
    v_min_rating := -100000.0;
    v_max_rating := 100000.0;
  ELSE
    IF p_rating_min IS NOT NULL THEN
      v_min_rating := user_rating + p_rating_min;
    ELSIF rating_tolerance IS NOT NULL THEN
      v_min_rating := user_rating - rating_tolerance;
    ELSE
      v_min_rating := -100000.0;
    END IF;

    IF p_rating_max IS NOT NULL THEN
      v_max_rating := user_rating + p_rating_max;
    ELSIF rating_tolerance IS NOT NULL THEN
      v_max_rating := user_rating + rating_tolerance;
    ELSE
      v_max_rating := 100000.0;
    END IF;
  END IF;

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
      OR (
        p.rating >= v_min_rating
        AND p.rating <= v_max_rating
        AND user_rating >= COALESCE(m.creator_rating_min, -100000.0)
        AND user_rating <= COALESCE(m.creator_rating_max, 100000.0)
      )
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
      creator_rating_min,
      creator_rating_max,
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
      v_min_rating,
      v_max_rating,
      v_init_ms,
      v_init_ms
    )
    RETURNING id INTO v_new_id;

    RETURN v_new_id;
  END IF;
END;
$$;
