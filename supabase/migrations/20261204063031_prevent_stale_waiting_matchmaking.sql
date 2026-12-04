UPDATE public.matches
SET status = 'abandoned', updated_at = NOW()
WHERE status = 'waiting' AND created_at < NOW() - INTERVAL '10 minutes';

CREATE OR REPLACE FUNCTION public.join_matchmaking(rating_tolerance double precision DEFAULT 150.0)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
DECLARE
    found_match_id UUID;
    user_uid UUID;
    user_rating FLOAT;
BEGIN
    user_uid := auth.uid();
    IF user_uid IS NULL THEN
        RAISE EXCEPTION 'Not authenticated';
    END IF;

    -- Clean up any stale waiting matches created by this user
    UPDATE public.matches
    SET status = 'abandoned', updated_at = NOW()
    WHERE white_player_id = user_uid
      AND status = 'waiting';

    -- Get user's current rating
    SELECT rating INTO user_rating FROM public.profiles WHERE id = user_uid;
    IF user_rating IS NULL THEN
        RAISE EXCEPTION 'Profile not found';
    END IF;

    -- Try to find and lock an open recent match within the rating tolerance
    SELECT m.id INTO found_match_id
    FROM public.matches m
    JOIN public.profiles p ON p.id = m.white_player_id
    WHERE m.status = 'waiting'
      AND m.white_player_id != user_uid
      AND m.created_at > NOW() - INTERVAL '10 minutes'
      AND ABS(p.rating - user_rating) <= rating_tolerance
    ORDER BY m.created_at DESC
    LIMIT 1
    FOR UPDATE SKIP LOCKED;

    IF found_match_id IS NOT NULL THEN
        UPDATE public.matches
        SET status = 'in_progress', black_player_id = user_uid, updated_at = NOW()
        WHERE id = found_match_id;
        RETURN found_match_id;
    ELSE
        INSERT INTO public.matches (white_player_id, status)
        VALUES (user_uid, 'waiting')
        RETURNING id INTO found_match_id;
        RETURN found_match_id;
    END IF;
END;
$function$;
