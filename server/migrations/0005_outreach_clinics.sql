ALTER TABLE "clinic_touchpoints" ADD COLUMN IF NOT EXISTS "kind" text DEFAULT 'note' NOT NULL;
--> statement-breakpoint
ALTER TABLE "clinic_touchpoints" ADD COLUMN IF NOT EXISTS "next_follow_up" text;
