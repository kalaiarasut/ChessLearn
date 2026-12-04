ALTER TABLE public.matches
  ADD COLUMN IF NOT EXISTS ratings_applied boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.apply_match_ratings(
  p_match_id uuid,
  p_white_rating double precision,
  p_white_rd double precision,
  p_white_vol double precision,
  p_black_rating double precision,
  p_black_rd double precision,
  p_black_vol double precision
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_white_id uuid;
  v_black_id uuid;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT white_player_id, black_player_id
  INTO v_white_id, v_black_id
  FROM public.matches
  WHERE id = p_match_id
    AND status IN ('finished', 'abandoned')
    AND ratings_applied = false
    AND (white_player_id = v_user_id OR black_player_id = v_user_id)
  FOR UPDATE;

  IF NOT FOUND OR v_white_id IS NULL OR v_black_id IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.matches
  SET ratings_applied = true
  WHERE id = p_match_id;

  UPDATE public.profiles
  SET rating = p_white_rating,
      rd = p_white_rd,
      volatility = p_white_vol,
      updated_at = NOW()
  WHERE id = v_white_id;

  UPDATE public.profiles
  SET rating = p_black_rating,
      rd = p_black_rd,
      volatility = p_black_vol,
      updated_at = NOW()
  WHERE id = v_black_id;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.apply_match_ratings(uuid, double precision, double precision, double precision, double precision, double precision, double precision) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.apply_match_ratings(uuid, double precision, double precision, double precision, double precision, double precision, double precision) TO authenticated;
