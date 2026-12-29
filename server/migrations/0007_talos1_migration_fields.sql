ALTER TABLE public.clinics
  ADD COLUMN IF NOT EXISTS snoozed_until timestamptz,
  ADD COLUMN IF NOT EXISTS next_scheduled_touchpoint timestamptz;

ALTER TABLE public.nido_items
  ADD COLUMN IF NOT EXISTS phase text;
