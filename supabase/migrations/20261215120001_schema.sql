CREATE TABLE "action_items" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"business_id" text,
	"report_id" text NOT NULL,
	"item_key" text NOT NULL,
	"source_bot" text NOT NULL,
	"week_of" text NOT NULL,
	"kind" text DEFAULT 'fyi' NOT NULL,
	"text" text NOT NULL,
	"options" jsonb,
	"due_at" timestamp with time zone,
	"decision" text,
	"comment" text,
	"status" text,
	"status_note" text,
	"decided_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "api_keys" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"bot_id" text,
	"label" text NOT NULL,
	"prefix" text NOT NULL,
	"hash" text NOT NULL,
	"scopes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"business_ids" jsonb,
	"revoked_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "appointment_proposals" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"business_id" text NOT NULL,
	"proposal_key" text NOT NULL,
	"client_id" text NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone,
	"location" text,
	"session_type" text,
	"source_snippet" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"write_error" text,
	"start_key" text NOT NULL,
	"decision_note" text,
	"decided_at" timestamp with time zone,
	"applied_session_id" text,
	"test_mode" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" text,
	"action" text NOT NULL,
	"entity_type" text,
	"entity_id" text,
	"meta" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"device_id" text,
	"unlocked_until" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "blocked_addresses" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"business_id" text NOT NULL,
	"email" text NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bot_messages" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"user_id" text,
	"to_bot" text NOT NULL,
	"text" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"reply" text,
	"note" text,
	"client_msg_id" text,
	"webhook_status" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bots" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"business_id" text,
	"slug" text NOT NULL,
	"display_name" text NOT NULL,
	"epithet" text DEFAULT '' NOT NULL,
	"glyph" text DEFAULT '✶' NOT NULL,
	"hue" integer DEFAULT 36 NOT NULL,
	"role_label" text DEFAULT '' NOT NULL,
	"coordinator" boolean DEFAULT false NOT NULL,
	"expects_weekly" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"last_activity_at" timestamp with time zone,
	"last_report_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "brief_dismissals" (
	"brief_id" text NOT NULL,
	"user_id" text NOT NULL,
	"dismissed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "brief_dismissals_brief_id_user_id_pk" PRIMARY KEY("brief_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "briefs" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"kind" text NOT NULL,
	"brief_date" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "businesses" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"epithet" text DEFAULT '' NOT NULL,
	"deity_name" text DEFAULT '' NOT NULL,
	"glyph" text DEFAULT '✶' NOT NULL,
	"hue" integer DEFAULT 36 NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"expects_weekly" boolean DEFAULT false NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "client_notes" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"client_id" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clients" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"business_id" text NOT NULL,
	"external_id" text,
	"name" text NOT NULL,
	"phone" text,
	"email" text,
	"address" text,
	"status" text DEFAULT 'active' NOT NULL,
	"client_type" text DEFAULT 'unset' NOT NULL,
	"billing_mode" text DEFAULT 'package' NOT NULL,
	"status_summary" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clinic_touchpoints" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"clinic_id" text NOT NULL,
	"happened_on" text NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clinics" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"business_id" text NOT NULL,
	"external_id" text,
	"name" text NOT NULL,
	"contact_name" text,
	"phone" text,
	"email" text,
	"address" text,
	"scope_of_practice" text,
	"cadence_days" integer DEFAULT 14 NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"relationship_summary" text,
	"last_touch_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commission_aliases" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"business_id" text NOT NULL,
	"label" text NOT NULL,
	"clinic_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commission_orders" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"business_id" text NOT NULL,
	"clinic_id" text,
	"order_number" text NOT NULL,
	"customer" text NOT NULL,
	"order_date" text,
	"commission_status" text,
	"order_status" text,
	"order_total_cents" integer DEFAULT 0 NOT NULL,
	"earned_cents" integer DEFAULT 0 NOT NULL,
	"paid_cents" integer DEFAULT 0 NOT NULL,
	"pending_cents" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "decisions" (
	"id" bigint PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"business_id" text,
	"bot_slug" text,
	"kind" text NOT NULL,
	"entity_type" text,
	"entity_id" text,
	"payload" jsonb NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"test_mode" boolean DEFAULT false NOT NULL,
	"picked_up_at" timestamp with time zone,
	"acked_at" timestamp with time zone,
	"ack_status" text,
	"ack_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "device_pins" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"device_id" text NOT NULL,
	"pin_hash" text NOT NULL,
	"fails" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"business_id" text,
	"owner_type" text NOT NULL,
	"owner_id" text,
	"category" text,
	"file_name" text NOT NULL,
	"mime" text NOT NULL,
	"content_base64" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "draft_recipients" (
	"draft_id" text NOT NULL,
	"client_id" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "draft_recipients_draft_id_client_id_pk" PRIMARY KEY("draft_id","client_id")
);
--> statement-breakpoint
CREATE TABLE "gateway_status" (
	"tenant_id" text PRIMARY KEY NOT NULL,
	"mode" text,
	"server_status" text,
	"device_status" text,
	"last_seen" timestamp with time zone,
	"detail" text,
	"checked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "id_counters" (
	"name" text PRIMARY KEY NOT NULL,
	"value" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ingest_receipts" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"request_id" text NOT NULL,
	"response" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lead_events" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"lead_id" text NOT NULL,
	"event_type" text NOT NULL,
	"summary" text,
	"note" text,
	"draft_text" text,
	"draft_hash" text,
	"reply_text" text,
	"source" text,
	"event_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "leads" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"business_id" text NOT NULL,
	"external_id" text NOT NULL,
	"practice_name" text NOT NULL,
	"city" text,
	"territory" text,
	"status" text DEFAULT 'cold' NOT NULL,
	"medical_director" text,
	"public_email" text,
	"phone" text,
	"website" text,
	"contact_form_url" text,
	"address" text,
	"notes" text,
	"needs_decision" boolean DEFAULT false NOT NULL,
	"was_reopened" boolean DEFAULT false NOT NULL,
	"last_touch_at" timestamp with time zone,
	"test_mode" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "magic_links" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nido_items" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"business_id" text NOT NULL,
	"category" text DEFAULT 'General' NOT NULL,
	"text" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nido_log" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"business_id" text NOT NULL,
	"category" text DEFAULT '' NOT NULL,
	"happened_on" text NOT NULL,
	"contact" text,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "outreach_batches" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"business_id" text NOT NULL,
	"batch_key" text NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"kind" text DEFAULT 'outreach' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"regions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"test_mode" boolean DEFAULT false NOT NULL,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "outreach_drafts" (
	"id" text PRIMARY KEY NOT NULL,
	"batch_id" text NOT NULL,
	"tenant_id" text NOT NULL,
	"lead_id" text NOT NULL,
	"draft_key" text NOT NULL,
	"subject" text,
	"draft_text" text NOT NULL,
	"draft_hash" text NOT NULL,
	"approved_hash" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"failure_reason" text,
	"first_line" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "packages" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"business_id" text NOT NULL,
	"client_id" text NOT NULL,
	"external_id" text,
	"session_type" text NOT NULL,
	"sessions_purchased" integer NOT NULL,
	"sessions_used" integer DEFAULT 0 NOT NULL,
	"price_cents" integer,
	"travel_fee_cents" integer DEFAULT 0 NOT NULL,
	"purchased_on" text,
	"renewal_status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"business_id" text NOT NULL,
	"client_id" text NOT NULL,
	"external_id" text,
	"label" text NOT NULL,
	"amount_cents" integer NOT NULL,
	"paid_cents" integer DEFAULT 0 NOT NULL,
	"due_on" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "practice_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"business_id" text NOT NULL,
	"client_id" text NOT NULL,
	"package_id" text,
	"external_id" text,
	"proposal_id" text,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	"location" text,
	"session_type" text NOT NULL,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"nonclinical_note" text,
	"checkin_draft" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "push_subscriptions" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"user_id" text NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quotes" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"body" text NOT NULL,
	"tone" text,
	"attribution" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rate_limits" (
	"key" text PRIMARY KEY NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sms_ledger" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"business_id" text,
	"draft_id" text,
	"client_id" text,
	"purpose" text NOT NULL,
	"to_phone" text NOT NULL,
	"body_text" text NOT NULL,
	"body_hash" text NOT NULL,
	"status" text NOT NULL,
	"error" text,
	"gateway_message_id" text,
	"idempotency_key" text NOT NULL,
	"attempt" integer DEFAULT 1 NOT NULL,
	"dismissed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "social_batches" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"business_id" text NOT NULL,
	"batch_key" text NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"note" text,
	"expires_at" timestamp with time zone,
	"test_mode" boolean DEFAULT false NOT NULL,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "social_items" (
	"id" text PRIMARY KEY NOT NULL,
	"batch_id" text NOT NULL,
	"tenant_id" text NOT NULL,
	"item_no" integer NOT NULL,
	"platform" text NOT NULL,
	"action" text NOT NULL,
	"target_handle" text,
	"target_display_name" text,
	"target_url" text,
	"target_context" text,
	"parent_comment" text,
	"prior_attempt" text,
	"draft_text" text,
	"draft_hash" text,
	"connection_note" text,
	"decision" text,
	"final_text" text,
	"final_hash" text,
	"result_status" text,
	"result_reason" text,
	"live_url" text
);
--> statement-breakpoint
CREATE TABLE "tenant_secrets" (
	"tenant_id" text NOT NULL,
	"name" text NOT NULL,
	"ciphertext" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenant_secrets_tenant_id_name_pk" PRIMARY KEY("tenant_id","name")
);
--> statement-breakpoint
CREATE TABLE "tenants" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"product_name" text DEFAULT 'Talos' NOT NULL,
	"tagline" text DEFAULT '' NOT NULL,
	"timezone" text DEFAULT 'America/New_York' NOT NULL,
	"quiet_start" integer DEFAULT 8 NOT NULL,
	"quiet_end" integer DEFAULT 21 NOT NULL,
	"undo_ms" integer DEFAULT 8000 NOT NULL,
	"weekly_deadline_dow" integer DEFAULT 7 NOT NULL,
	"weekly_deadline_hour" integer DEFAULT 12 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "text_drafts" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"business_id" text NOT NULL,
	"draft_key" text NOT NULL,
	"client_id" text,
	"recipient_mode" text DEFAULT 'single' NOT NULL,
	"purpose" text,
	"thread_ref" text,
	"draft_text" text NOT NULL,
	"draft_hash" text NOT NULL,
	"final_text" text,
	"final_hash" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"send_state" text,
	"send_after" timestamp with time zone,
	"send_error" text,
	"release_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"inbound_preview" text,
	"test_mode" boolean DEFAULT false NOT NULL,
	"force_send" boolean DEFAULT false NOT NULL,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"redraft" boolean DEFAULT false NOT NULL,
	"withdrawn_by" text,
	"withdraw_reason" text,
	"attempt" integer DEFAULT 0 NOT NULL,
	"rate_limited" integer DEFAULT 0 NOT NULL,
	"gateway_message_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trading_snapshots" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"business_id" text NOT NULL,
	"payload" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"email" text NOT NULL,
	"display_name" text NOT NULL,
	"phone_e164" text,
	"role" text DEFAULT 'owner' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "watch_briefs" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"business_id" text NOT NULL,
	"watch" text NOT NULL,
	"week_of" text NOT NULL,
	"brief_text" text DEFAULT '' NOT NULL,
	"actions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "watch_items" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"business_id" text NOT NULL,
	"watch" text NOT NULL,
	"category" text,
	"title" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"source_url" text,
	"found_date" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "webauthn_challenges" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text,
	"email" text,
	"kind" text NOT NULL,
	"challenge" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "webauthn_credentials" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"public_key" text NOT NULL,
	"counter" integer DEFAULT 0 NOT NULL,
	"transports" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "weekly_reports" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"business_id" text,
	"bot_slug" text NOT NULL,
	"week_of" text NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"metrics" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"prev_metrics" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"series" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"links" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"upcoming" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"test_mode" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "action_item_key" ON "action_items" USING btree ("report_id","item_key");--> statement-breakpoint
CREATE UNIQUE INDEX "api_keys_hash" ON "api_keys" USING btree ("hash");--> statement-breakpoint
CREATE UNIQUE INDEX "appt_proposal_key" ON "appointment_proposals" USING btree ("tenant_id","proposal_key");--> statement-breakpoint
CREATE INDEX "audit_tenant_time" ON "audit_log" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "auth_sessions_token" ON "auth_sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "blocked_email" ON "blocked_addresses" USING btree ("tenant_id","business_id","email");--> statement-breakpoint
CREATE UNIQUE INDEX "bot_msg_client" ON "bot_messages" USING btree ("tenant_id","client_msg_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bots_slug" ON "bots" USING btree ("tenant_id","slug");--> statement-breakpoint
CREATE UNIQUE INDEX "businesses_slug" ON "businesses" USING btree ("tenant_id","slug");--> statement-breakpoint
CREATE INDEX "client_notes_client" ON "client_notes" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "clients_business" ON "clients" USING btree ("tenant_id","business_id");--> statement-breakpoint
CREATE UNIQUE INDEX "clients_external" ON "clients" USING btree ("tenant_id","business_id","external_id");--> statement-breakpoint
CREATE UNIQUE INDEX "clinics_external" ON "clinics" USING btree ("tenant_id","business_id","external_id");--> statement-breakpoint
CREATE UNIQUE INDEX "commission_alias" ON "commission_aliases" USING btree ("tenant_id","business_id","label");--> statement-breakpoint
CREATE UNIQUE INDEX "commission_order" ON "commission_orders" USING btree ("tenant_id","order_number");--> statement-breakpoint
CREATE INDEX "decisions_open" ON "decisions" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "device_pins_user_device" ON "device_pins" USING btree ("user_id","device_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ingest_request" ON "ingest_receipts" USING btree ("tenant_id","request_id");--> statement-breakpoint
CREATE INDEX "lead_events_lead" ON "lead_events" USING btree ("lead_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "leads_external" ON "leads" USING btree ("tenant_id","business_id","external_id");--> statement-breakpoint
CREATE UNIQUE INDEX "magic_links_token" ON "magic_links" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "outreach_batch_key" ON "outreach_batches" USING btree ("tenant_id","batch_key");--> statement-breakpoint
CREATE UNIQUE INDEX "outreach_draft_key" ON "outreach_drafts" USING btree ("batch_id","draft_key");--> statement-breakpoint
CREATE INDEX "packages_client" ON "packages" USING btree ("client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "packages_external" ON "packages" USING btree ("tenant_id","business_id","external_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_external" ON "payments" USING btree ("tenant_id","business_id","external_id");--> statement-breakpoint
CREATE INDEX "sessions_business_start" ON "practice_sessions" USING btree ("tenant_id","business_id","starts_at");--> statement-breakpoint
CREATE UNIQUE INDEX "sessions_external" ON "practice_sessions" USING btree ("tenant_id","business_id","external_id");--> statement-breakpoint
CREATE UNIQUE INDEX "push_endpoint" ON "push_subscriptions" USING btree ("endpoint");--> statement-breakpoint
CREATE UNIQUE INDEX "sms_ledger_idem" ON "sms_ledger" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "sms_ledger_gateway" ON "sms_ledger" USING btree ("gateway_message_id");--> statement-breakpoint
CREATE UNIQUE INDEX "social_batch_key" ON "social_batches" USING btree ("tenant_id","batch_key");--> statement-breakpoint
CREATE UNIQUE INDEX "social_item_no" ON "social_items" USING btree ("batch_id","item_no");--> statement-breakpoint
CREATE UNIQUE INDEX "text_drafts_key" ON "text_drafts" USING btree ("tenant_id","draft_key");--> statement-breakpoint
CREATE INDEX "text_drafts_send" ON "text_drafts" USING btree ("tenant_id","send_state");--> statement-breakpoint
CREATE UNIQUE INDEX "trading_business" ON "trading_snapshots" USING btree ("tenant_id","business_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email" ON "users" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "watch_brief" ON "watch_briefs" USING btree ("tenant_id","business_id","watch","week_of");--> statement-breakpoint
CREATE UNIQUE INDEX "weekly_bot_week" ON "weekly_reports" USING btree ("tenant_id","bot_slug","week_of");