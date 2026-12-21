ALTER TABLE "documents" ALTER COLUMN "content_base64" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN IF NOT EXISTS "bucket" text;
--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN IF NOT EXISTS "storage_path" text;
--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN IF NOT EXISTS "byte_size" integer;
--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN IF NOT EXISTS "external_id" text;
--> statement-breakpoint
ALTER TABLE "client_notes" ADD COLUMN IF NOT EXISTS "external_id" text;
--> statement-breakpoint
ALTER TABLE "packages" ADD COLUMN IF NOT EXISTS "notes" text;
--> statement-breakpoint
ALTER TABLE "practice_sessions" ADD COLUMN IF NOT EXISTS "travel_fee_cents" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "paid_on" text;
--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "method" text;
--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "package_id" text;
--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "session_id" text;
--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "note" text;
--> statement-breakpoint
ALTER TABLE "clinic_touchpoints" ADD COLUMN IF NOT EXISTS "external_id" text;
--> statement-breakpoint
ALTER TABLE "nido_items" ADD COLUMN IF NOT EXISTS "external_id" text;
--> statement-breakpoint
ALTER TABLE "nido_log" ADD COLUMN IF NOT EXISTS "external_id" text;
--> statement-breakpoint
ALTER TABLE "watch_items" ADD COLUMN IF NOT EXISTS "external_id" text;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "documents_external" ON "documents" ("tenant_id", "external_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "documents_owner" ON "documents" ("tenant_id", "owner_type", "owner_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "client_notes_external" ON "client_notes" ("tenant_id", "external_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "clinic_touchpoints_external" ON "clinic_touchpoints" ("tenant_id", "external_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "nido_items_external" ON "nido_items" ("tenant_id", "external_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "nido_log_external" ON "nido_log" ("tenant_id", "external_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "watch_items_external" ON "watch_items" ("tenant_id", "external_id");
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'storage') THEN
    EXECUTE 'insert into storage.buckets (id, name, public) values (''client-evaluations'', ''client-evaluations'', false) on conflict (id) do nothing';
    EXECUTE 'insert into storage.buckets (id, name, public) values (''philosophy'', ''philosophy'', false) on conflict (id) do nothing';
    EXECUTE 'insert into storage.buckets (id, name, public) values (''nido'', ''nido'', false) on conflict (id) do nothing';
  END IF;
END $$;
