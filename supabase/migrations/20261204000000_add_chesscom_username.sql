-- Store linked Chess.com username per user in user_preferences
ALTER TABLE IF EXISTS public.user_preferences
  ADD COLUMN IF NOT EXISTS chesscom_username TEXT;
