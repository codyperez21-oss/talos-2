ALTER TABLE "commission_orders" ADD COLUMN IF NOT EXISTS "source" text DEFAULT 'path' NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "commission_order_items" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"business_id" text NOT NULL,
	"order_id" text NOT NULL REFERENCES "public"."commission_orders"("id") ON DELETE cascade,
	"clinic_id" text REFERENCES "public"."clinics"("id") ON DELETE set null,
	"source" text DEFAULT 'path' NOT NULL,
	"product" text NOT NULL,
	"sku" text,
	"qty" integer DEFAULT 1 NOT NULL,
	"unit_price_cents" integer DEFAULT 0 NOT NULL,
	"discount_cents" integer DEFAULT 0 NOT NULL,
	"line_total_cents" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "commission_order_items_clinic" ON "commission_order_items" ("tenant_id","business_id","clinic_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "commission_order_items_order" ON "commission_order_items" ("order_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "partner_payouts" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"business_id" text NOT NULL,
	"share_group_id" text NOT NULL REFERENCES "public"."revenue_share_groups"("id") ON DELETE cascade,
	"period" text NOT NULL,
	"amount_cents" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"paid_at" timestamp with time zone,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partner_payout_period" UNIQUE ("tenant_id","business_id","share_group_id","period")
);
--> statement-breakpoint
ALTER TABLE "commission_order_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "partner_payouts" ENABLE ROW LEVEL SECURITY;
