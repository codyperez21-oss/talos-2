ALTER TABLE public.practice_sessions
  ADD COLUMN IF NOT EXISTS notes_submitted_at timestamptz,
  ADD COLUMN IF NOT EXISTS notes_focus_tag text,
  ADD COLUMN IF NOT EXISTS notes_delivery text,
  ADD COLUMN IF NOT EXISTS confirmation_reply text,
  ADD COLUMN IF NOT EXISTS confirmation_reply_at timestamptz,
  ADD COLUMN IF NOT EXISTS confirmation_reschedule_note text;
