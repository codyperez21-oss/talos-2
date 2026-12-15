export const revenueMigrationSql = `ALTER TABLE "clinics" ADD COLUMN "share_group_id" text;
--> statement-breakpoint
CREATE TABLE "revenue_share_groups" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"business_id" text NOT NULL,
	"name" text NOT NULL,
	"partner_label" text NOT NULL,
	"partner_percent" integer NOT NULL CHECK ("partner_percent" >= 0 AND "partner_percent" <= 100),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "revenue_snapshots" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"business_id" text NOT NULL,
	"clinic_id" text NOT NULL,
	"source" text NOT NULL,
	"period" text NOT NULL,
	"gross_cents" integer NOT NULL,
	"commission_cents" integer NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"as_of" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "revenue_snapshot_key" ON "revenue_snapshots" USING btree ("business_id","clinic_id","source","period");
`
