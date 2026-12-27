CREATE TABLE IF NOT EXISTS "desk_states" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"item_key" text NOT NULL,
	"state" text NOT NULL,
	"snooze_until" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "desk_state_key" ON "desk_states" USING btree ("tenant_id","item_key");
--> statement-breakpoint
ALTER TABLE "desk_states" ENABLE ROW LEVEL SECURITY;
