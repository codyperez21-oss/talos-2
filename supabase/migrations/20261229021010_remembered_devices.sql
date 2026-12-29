ALTER TABLE public.auth_sessions
  ADD COLUMN IF NOT EXISTS last_used_at timestamptz,
  ADD COLUMN IF NOT EXISTS label text;

UPDATE public.auth_sessions
SET last_used_at = created_at
WHERE last_used_at IS NULL;

CREATE INDEX IF NOT EXISTS auth_sessions_user ON public.auth_sessions (user_id);
