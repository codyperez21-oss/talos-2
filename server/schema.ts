import { bigint, boolean, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uniqueIndex } from 'drizzle-orm/pg-core'

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })

export type BusinessConfig = {
  initial_cents?: number
  initial_minutes?: number
  session_cents?: number
  session_minutes?: number
  checkin_template?: string
  review_line?: string
  phase?: string
  auto_send_day_before?: boolean
  last_day_after_run?: string
  last_day_before_run?: string
}

export const tenants = pgTable('tenants', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  productName: text('product_name').notNull().default('Talos'),
  tagline: text('tagline').notNull().default(''),
  timezone: text('timezone').notNull().default('America/New_York'),
  quietStart: integer('quiet_start').notNull().default(8),
  quietEnd: integer('quiet_end').notNull().default(21),
  undoMs: integer('undo_ms').notNull().default(8000),
  weeklyDeadlineDow: integer('weekly_deadline_dow').notNull().default(7),
  weeklyDeadlineHour: integer('weekly_deadline_hour').notNull().default(12),
  createdAt: ts('created_at').notNull().defaultNow(),
})

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull(),
  phoneE164: text('phone_e164'),
  role: text('role').notNull().default('owner'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('users_email').on(t.email)])

export const authSessions = pgTable('auth_sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  tokenHash: text('token_hash').notNull(),
  deviceId: text('device_id'),
  unlockedUntil: ts('unlocked_until'),
  expiresAt: ts('expires_at').notNull(),
  lastUsedAt: ts('last_used_at'),
  label: text('label'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('auth_sessions_token').on(t.tokenHash), index('auth_sessions_user').on(t.userId)])

export const magicLinks = pgTable('magic_links', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  tokenHash: text('token_hash').notNull(),
  expiresAt: ts('expires_at').notNull(),
  usedAt: ts('used_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('magic_links_token').on(t.tokenHash)])

export const webauthnCredentials = pgTable('webauthn_credentials', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  publicKey: text('public_key').notNull(),
  counter: integer('counter').notNull().default(0),
  transports: text('transports'),
  createdAt: ts('created_at').notNull().defaultNow(),
})

export const webauthnChallenges = pgTable('webauthn_challenges', {
  id: text('id').primaryKey(),
  userId: text('user_id'),
  email: text('email'),
  kind: text('kind').notNull(),
  challenge: text('challenge').notNull(),
  expiresAt: ts('expires_at').notNull(),
})

export const devicePins = pgTable('device_pins', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  deviceId: text('device_id').notNull(),
  pinHash: text('pin_hash').notNull(),
  fails: integer('fails').notNull().default(0),
  lockedUntil: ts('locked_until'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('device_pins_user_device').on(t.userId, t.deviceId)])

export const businesses = pgTable('businesses', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  slug: text('slug').notNull(),
  name: text('name').notNull(),
  kind: text('kind').notNull(),
  epithet: text('epithet').notNull().default(''),
  deityName: text('deity_name').notNull().default(''),
  glyph: text('glyph').notNull().default('✶'),
  hue: integer('hue').notNull().default(36),
  sortOrder: integer('sort_order').notNull().default(0),
  expectsWeekly: boolean('expects_weekly').notNull().default(false),
  config: jsonb('config').$type<BusinessConfig>().notNull().default({}),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('businesses_slug').on(t.tenantId, t.slug)])

export const bots = pgTable('bots', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  businessId: text('business_id'),
  slug: text('slug').notNull(),
  displayName: text('display_name').notNull(),
  epithet: text('epithet').notNull().default(''),
  glyph: text('glyph').notNull().default('✶'),
  hue: integer('hue').notNull().default(36),
  roleLabel: text('role_label').notNull().default(''),
  coordinator: boolean('coordinator').notNull().default(false),
  expectsWeekly: boolean('expects_weekly').notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(0),
  lastActivityAt: ts('last_activity_at'),
  lastReportAt: ts('last_report_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('bots_slug').on(t.tenantId, t.slug)])

export const apiKeys = pgTable('api_keys', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  botId: text('bot_id'),
  label: text('label').notNull(),
  prefix: text('prefix').notNull(),
  hash: text('hash').notNull(),
  scopes: jsonb('scopes').$type<string[]>().notNull().default([]),
  businessIds: jsonb('business_ids').$type<string[] | null>(),
  revokedAt: ts('revoked_at'),
  lastUsedAt: ts('last_used_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('api_keys_hash').on(t.hash)])

export const tenantSecrets = pgTable('tenant_secrets', {
  tenantId: text('tenant_id').notNull(),
  name: text('name').notNull(),
  ciphertext: text('ciphertext').notNull(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.tenantId, t.name] })])

export const auditLog = pgTable('audit_log', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  actorType: text('actor_type').notNull(),
  actorId: text('actor_id'),
  action: text('action').notNull(),
  entityType: text('entity_type'),
  entityId: text('entity_id'),
  meta: jsonb('meta').$type<Record<string, string | number | boolean | null>>(),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('audit_tenant_time').on(t.tenantId, t.createdAt)])

export const rateLimits = pgTable('rate_limits', {
  key: text('key').primaryKey(),
  windowStart: ts('window_start').notNull(),
  count: integer('count').notNull(),
})

export const clients = pgTable('clients', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  businessId: text('business_id').notNull(),
  externalId: text('external_id'),
  name: text('name').notNull(),
  phone: text('phone'),
  email: text('email'),
  address: text('address'),
  status: text('status').notNull().default('active'),
  clientType: text('client_type').notNull().default('unset'),
  billingMode: text('billing_mode').notNull().default('package'),
  statusSummary: text('status_summary'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [
  index('clients_business').on(t.tenantId, t.businessId),
  uniqueIndex('clients_external').on(t.tenantId, t.businessId, t.externalId),
])

export const clientNotes = pgTable('client_notes', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  clientId: text('client_id').notNull(),
  externalId: text('external_id'),
  body: text('body').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [
  index('client_notes_client').on(t.clientId),
  uniqueIndex('client_notes_external').on(t.tenantId, t.externalId),
])

export const packages = pgTable('packages', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  businessId: text('business_id').notNull(),
  clientId: text('client_id').notNull(),
  externalId: text('external_id'),
  sessionType: text('session_type').notNull(),
  sessionsPurchased: integer('sessions_purchased').notNull(),
  sessionsUsed: integer('sessions_used').notNull().default(0),
  priceCents: integer('price_cents'),
  travelFeeCents: integer('travel_fee_cents').notNull().default(0),
  purchasedOn: text('purchased_on'),
  renewalStatus: text('renewal_status').notNull().default('active'),
  notes: text('notes'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [
  index('packages_client').on(t.clientId),
  uniqueIndex('packages_external').on(t.tenantId, t.businessId, t.externalId),
])

export const practiceSessions = pgTable('practice_sessions', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  businessId: text('business_id').notNull(),
  clientId: text('client_id').notNull(),
  packageId: text('package_id'),
  externalId: text('external_id'),
  proposalId: text('proposal_id'),
  startsAt: ts('starts_at').notNull(),
  endsAt: ts('ends_at'),
  location: text('location'),
  sessionType: text('session_type').notNull(),
  status: text('status').notNull().default('scheduled'),
  travelFeeCents: integer('travel_fee_cents').notNull().default(0),
  nonclinicalNote: text('nonclinical_note'),
  checkinDraft: text('checkin_draft'),
  notesSubmittedAt: ts('notes_submitted_at'),
  notesFocusTag: text('notes_focus_tag'),
  notesDelivery: text('notes_delivery'),
  confirmationReply: text('confirmation_reply'),
  confirmationReplyAt: ts('confirmation_reply_at'),
  confirmationRescheduleNote: text('confirmation_reschedule_note'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [
  index('sessions_business_start').on(t.tenantId, t.businessId, t.startsAt),
  uniqueIndex('sessions_external').on(t.tenantId, t.businessId, t.externalId),
])

export const payments = pgTable('payments', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  businessId: text('business_id').notNull(),
  clientId: text('client_id').notNull(),
  externalId: text('external_id'),
  label: text('label').notNull(),
  amountCents: integer('amount_cents').notNull(),
  paidCents: integer('paid_cents').notNull().default(0),
  dueOn: text('due_on'),
  paidOn: text('paid_on'),
  method: text('method'),
  packageId: text('package_id'),
  sessionId: text('session_id'),
  note: text('note'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('payments_external').on(t.tenantId, t.businessId, t.externalId)])

export const textDrafts = pgTable('text_drafts', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  businessId: text('business_id').notNull(),
  draftKey: text('draft_key').notNull(),
  clientId: text('client_id'),
  recipientMode: text('recipient_mode').notNull().default('single'),
  purpose: text('purpose'),
  threadRef: text('thread_ref'),
  draftText: text('draft_text').notNull(),
  draftHash: text('draft_hash').notNull(),
  finalText: text('final_text'),
  finalHash: text('final_hash'),
  status: text('status').notNull().default('pending'),
  sendState: text('send_state'),
  sendAfter: ts('send_after'),
  sendError: text('send_error'),
  releaseAt: ts('release_at'),
  expiresAt: ts('expires_at'),
  inboundPreview: text('inbound_preview'),
  testMode: boolean('test_mode').notNull().default(false),
  forceSend: boolean('force_send').notNull().default(false),
  decidedAt: ts('decided_at'),
  decisionNote: text('decision_note'),
  redraft: boolean('redraft').notNull().default(false),
  withdrawnBy: text('withdrawn_by'),
  withdrawReason: text('withdraw_reason'),
  attempt: integer('attempt').notNull().default(0),
  rateLimited: integer('rate_limited').notNull().default(0),
  gatewayMessageId: text('gateway_message_id'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('text_drafts_key').on(t.tenantId, t.draftKey),
  index('text_drafts_send').on(t.tenantId, t.sendState),
])

export const draftRecipients = pgTable('draft_recipients', {
  draftId: text('draft_id').notNull(),
  clientId: text('client_id').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
}, (t) => [primaryKey({ columns: [t.draftId, t.clientId] })])

export const smsLedger = pgTable('sms_ledger', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  businessId: text('business_id'),
  draftId: text('draft_id'),
  clientId: text('client_id'),
  purpose: text('purpose').notNull(),
  toPhone: text('to_phone').notNull(),
  bodyText: text('body_text').notNull(),
  bodyHash: text('body_hash').notNull(),
  status: text('status').notNull(),
  error: text('error'),
  gatewayMessageId: text('gateway_message_id'),
  idempotencyKey: text('idempotency_key').notNull(),
  attempt: integer('attempt').notNull().default(1),
  dismissedAt: ts('dismissed_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('sms_ledger_idem').on(t.idempotencyKey),
  index('sms_ledger_gateway').on(t.gatewayMessageId),
])

export const appointmentProposals = pgTable('appointment_proposals', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  businessId: text('business_id').notNull(),
  proposalKey: text('proposal_key').notNull(),
  clientId: text('client_id').notNull(),
  startAt: ts('start_at').notNull(),
  endAt: ts('end_at'),
  location: text('location'),
  sessionType: text('session_type'),
  sourceSnippet: text('source_snippet'),
  status: text('status').notNull().default('pending'),
  writeError: text('write_error'),
  startKey: text('start_key').notNull(),
  decisionNote: text('decision_note'),
  decidedAt: ts('decided_at'),
  appliedSessionId: text('applied_session_id'),
  testMode: boolean('test_mode').notNull().default(false),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('appt_proposal_key').on(t.tenantId, t.proposalKey)])

export const clinics = pgTable('clinics', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  businessId: text('business_id').notNull(),
  externalId: text('external_id'),
  name: text('name').notNull(),
  contactName: text('contact_name'),
  phone: text('phone'),
  email: text('email'),
  address: text('address'),
  scopeOfPractice: text('scope_of_practice'),
  cadenceDays: integer('cadence_days').notNull().default(14),
  status: text('status').notNull().default('active'),
  relationshipSummary: text('relationship_summary'),
  lastTouchAt: ts('last_touch_at'),
  shareGroupId: text('share_group_id'),
  snoozedUntil: ts('snoozed_until'),
  nextScheduledTouchpoint: ts('next_scheduled_touchpoint'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('clinics_external').on(t.tenantId, t.businessId, t.externalId)])

export const revenueShareGroups = pgTable('revenue_share_groups', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  businessId: text('business_id').notNull(),
  name: text('name').notNull(),
  partnerLabel: text('partner_label').notNull(),
  partnerPercent: integer('partner_percent').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
})

export const revenueSnapshots = pgTable('revenue_snapshots', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  businessId: text('business_id').notNull(),
  clinicId: text('clinic_id').notNull(),
  source: text('source').notNull(),
  period: text('period').notNull(),
  grossCents: integer('gross_cents').notNull(),
  commissionCents: integer('commission_cents').notNull(),
  currency: text('currency').notNull().default('USD'),
  asOf: ts('as_of').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('revenue_snapshot_key').on(t.businessId, t.clinicId, t.source, t.period)])

export const clinicTouchpoints = pgTable('clinic_touchpoints', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  clinicId: text('clinic_id').notNull(),
  happenedOn: text('happened_on').notNull(),
  kind: text('kind').notNull().default('note'),
  notes: text('notes').notNull().default(''),
  nextFollowUp: text('next_follow_up'),
  source: text('source').notNull().default('manual'),
  externalId: text('external_id'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('clinic_touchpoints_external').on(t.tenantId, t.externalId)])

export const commissionOrders = pgTable('commission_orders', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  businessId: text('business_id').notNull(),
  clinicId: text('clinic_id'),
  orderNumber: text('order_number').notNull(),
  customer: text('customer').notNull(),
  orderDate: text('order_date'),
  source: text('source').notNull().default('path'),
  commissionStatus: text('commission_status'),
  orderStatus: text('order_status'),
  orderTotalCents: integer('order_total_cents').notNull().default(0),
  earnedCents: integer('earned_cents').notNull().default(0),
  paidCents: integer('paid_cents').notNull().default(0),
  pendingCents: integer('pending_cents').notNull().default(0),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('commission_order').on(t.tenantId, t.orderNumber)])

export const commissionOrderItems = pgTable('commission_order_items', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  businessId: text('business_id').notNull(),
  orderId: text('order_id').notNull(),
  clinicId: text('clinic_id'),
  source: text('source').notNull().default('path'),
  product: text('product').notNull(),
  sku: text('sku'),
  qty: integer('qty').notNull().default(1),
  unitPriceCents: integer('unit_price_cents').notNull().default(0),
  discountCents: integer('discount_cents').notNull().default(0),
  lineTotalCents: integer('line_total_cents').notNull().default(0),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [
  index('commission_order_items_clinic').on(t.tenantId, t.businessId, t.clinicId),
  index('commission_order_items_order').on(t.orderId),
])

export const partnerPayouts = pgTable('partner_payouts', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  businessId: text('business_id').notNull(),
  shareGroupId: text('share_group_id').notNull(),
  period: text('period').notNull(),
  amountCents: integer('amount_cents').notNull().default(0),
  status: text('status').notNull().default('pending'),
  paidAt: ts('paid_at'),
  note: text('note'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [unique('partner_payout_period').on(t.tenantId, t.businessId, t.shareGroupId, t.period)])

export type PlatformMetric = {
  platform: string
  handle?: string
  followers: number
  delta?: number
  note?: string
}

export type WeeklyMetric = number | string | string[] | Record<string, number> | PlatformMetric[]

export const commissionAliases = pgTable('commission_aliases', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  businessId: text('business_id').notNull(),
  label: text('label').notNull(),
  clinicId: text('clinic_id').notNull(),
}, (t) => [uniqueIndex('commission_alias').on(t.tenantId, t.businessId, t.label)])

export const leads = pgTable('leads', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  businessId: text('business_id').notNull(),
  externalId: text('external_id').notNull(),
  practiceName: text('practice_name').notNull(),
  city: text('city'),
  territory: text('territory'),
  status: text('status').notNull().default('cold'),
  medicalDirector: text('medical_director'),
  publicEmail: text('public_email'),
  phone: text('phone'),
  website: text('website'),
  contactFormUrl: text('contact_form_url'),
  address: text('address'),
  notes: text('notes'),
  needsDecision: boolean('needs_decision').notNull().default(false),
  wasReopened: boolean('was_reopened').notNull().default(false),
  lastTouchAt: ts('last_touch_at'),
  testMode: boolean('test_mode').notNull().default(false),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('leads_external').on(t.tenantId, t.businessId, t.externalId)])

export const blockedAddresses = pgTable('blocked_addresses', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  businessId: text('business_id').notNull(),
  email: text('email').notNull(),
  reason: text('reason'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('blocked_email').on(t.tenantId, t.businessId, t.email)])

export const leadEvents = pgTable('lead_events', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  leadId: text('lead_id').notNull(),
  eventType: text('event_type').notNull(),
  summary: text('summary'),
  note: text('note'),
  draftText: text('draft_text'),
  draftHash: text('draft_hash'),
  replyText: text('reply_text'),
  source: text('source'),
  eventKey: text('event_key'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('lead_events_lead').on(t.leadId, t.createdAt)])

export const outreachBatches = pgTable('outreach_batches', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  businessId: text('business_id').notNull(),
  batchKey: text('batch_key').notNull(),
  label: text('label').notNull().default(''),
  kind: text('kind').notNull().default('outreach'),
  status: text('status').notNull().default('pending'),
  regions: jsonb('regions').$type<string[]>().notNull().default([]),
  testMode: boolean('test_mode').notNull().default(false),
  decidedAt: ts('decided_at'),
  decisionNote: text('decision_note'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('outreach_batch_key').on(t.tenantId, t.batchKey)])

export const outreachDrafts = pgTable('outreach_drafts', {
  id: text('id').primaryKey(),
  batchId: text('batch_id').notNull(),
  tenantId: text('tenant_id').notNull(),
  leadId: text('lead_id').notNull(),
  draftKey: text('draft_key').notNull(),
  subject: text('subject'),
  draftText: text('draft_text').notNull(),
  draftHash: text('draft_hash').notNull(),
  approvedHash: text('approved_hash'),
  status: text('status').notNull().default('pending'),
  failureReason: text('failure_reason'),
  firstLine: text('first_line'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('outreach_draft_key').on(t.batchId, t.draftKey)])

export const socialBatches = pgTable('social_batches', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  businessId: text('business_id').notNull(),
  batchKey: text('batch_key').notNull(),
  label: text('label').notNull().default(''),
  status: text('status').notNull().default('pending'),
  note: text('note'),
  expiresAt: ts('expires_at'),
  testMode: boolean('test_mode').notNull().default(false),
  decidedAt: ts('decided_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('social_batch_key').on(t.tenantId, t.batchKey)])

export const socialItems = pgTable('social_items', {
  id: text('id').primaryKey(),
  batchId: text('batch_id').notNull(),
  tenantId: text('tenant_id').notNull(),
  itemNo: integer('item_no').notNull(),
  platform: text('platform').notNull(),
  action: text('action').notNull(),
  targetHandle: text('target_handle'),
  targetDisplayName: text('target_display_name'),
  targetUrl: text('target_url'),
  targetContext: text('target_context'),
  parentComment: text('parent_comment'),
  priorAttempt: text('prior_attempt'),
  draftText: text('draft_text'),
  draftHash: text('draft_hash'),
  connectionNote: text('connection_note'),
  decision: text('decision'),
  finalText: text('final_text'),
  finalHash: text('final_hash'),
  resultStatus: text('result_status'),
  resultReason: text('result_reason'),
  liveUrl: text('live_url'),
}, (t) => [uniqueIndex('social_item_no').on(t.batchId, t.itemNo)])

export const weeklyReports = pgTable('weekly_reports', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  businessId: text('business_id'),
  botSlug: text('bot_slug').notNull(),
  weekOf: text('week_of').notNull(),
  title: text('title').notNull().default(''),
  summary: text('summary').notNull().default(''),
  metrics: jsonb('metrics').$type<Record<string, WeeklyMetric>>().notNull().default({}),
  prevMetrics: jsonb('prev_metrics').$type<Record<string, WeeklyMetric>>().notNull().default({}),
  series: jsonb('series').$type<{ label: string; points: { date: string; value: number }[] }[]>().notNull().default([]),
  links: jsonb('links').$type<{ label: string; url: string }[]>().notNull().default([]),
  upcoming: jsonb('upcoming').$type<{ at: string; label: string }[]>().notNull().default([]),
  testMode: boolean('test_mode').notNull().default(false),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('weekly_bot_week').on(t.tenantId, t.botSlug, t.weekOf)])

export const actionItems = pgTable('action_items', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  businessId: text('business_id'),
  reportId: text('report_id').notNull(),
  itemKey: text('item_key').notNull(),
  sourceBot: text('source_bot').notNull(),
  weekOf: text('week_of').notNull(),
  kind: text('kind').notNull().default('fyi'),
  text: text('text').notNull(),
  options: jsonb('options').$type<{ id: string; label: string }[]>(),
  dueAt: ts('due_at'),
  decision: text('decision'),
  comment: text('comment'),
  status: text('status'),
  statusNote: text('status_note'),
  decidedAt: ts('decided_at'),
}, (t) => [uniqueIndex('action_item_key').on(t.reportId, t.itemKey)])

export const decisions = pgTable('decisions', {
  id: bigint('id', { mode: 'number' }).primaryKey(),
  tenantId: text('tenant_id').notNull(),
  businessId: text('business_id'),
  botSlug: text('bot_slug'),
  kind: text('kind').notNull(),
  entityType: text('entity_type'),
  entityId: text('entity_id'),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  status: text('status').notNull().default('open'),
  testMode: boolean('test_mode').notNull().default(false),
  pickedUpAt: ts('picked_up_at'),
  ackedAt: ts('acked_at'),
  ackStatus: text('ack_status'),
  ackNote: text('ack_note'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('decisions_open').on(t.tenantId, t.status)])

export const idCounters = pgTable('id_counters', {
  name: text('name').primaryKey(),
  value: bigint('value', { mode: 'number' }).notNull(),
})

export const botMessages = pgTable('bot_messages', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  userId: text('user_id'),
  toBot: text('to_bot').notNull(),
  text: text('text').notNull(),
  status: text('status').notNull().default('queued'),
  reply: text('reply'),
  note: text('note'),
  clientMsgId: text('client_msg_id'),
  webhookStatus: text('webhook_status'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('bot_msg_client').on(t.tenantId, t.clientMsgId)])

export const tradingSnapshots = pgTable('trading_snapshots', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  businessId: text('business_id').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('trading_business').on(t.tenantId, t.businessId)])

export const nidoItems = pgTable('nido_items', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  businessId: text('business_id').notNull(),
  category: text('category').notNull().default('General'),
  text: text('text').notNull(),
  status: text('status').notNull().default('pending'),
  sortOrder: integer('sort_order').notNull().default(0),
  externalId: text('external_id'),
  phase: text('phase'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('nido_items_external').on(t.tenantId, t.externalId)])

export const nidoLog = pgTable('nido_log', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  businessId: text('business_id').notNull(),
  category: text('category').notNull().default(''),
  happenedOn: text('happened_on').notNull(),
  contact: text('contact'),
  notes: text('notes').notNull().default(''),
  externalId: text('external_id'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('nido_log_external').on(t.tenantId, t.externalId)])

export const documents = pgTable('documents', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  businessId: text('business_id'),
  ownerType: text('owner_type').notNull(),
  ownerId: text('owner_id'),
  category: text('category'),
  fileName: text('file_name').notNull(),
  mime: text('mime').notNull(),
  contentBase64: text('content_base64'),
  bucket: text('bucket'),
  storagePath: text('storage_path'),
  byteSize: integer('byte_size'),
  externalId: text('external_id'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [
  index('documents_owner').on(t.tenantId, t.ownerType, t.ownerId),
  uniqueIndex('documents_external').on(t.tenantId, t.externalId),
])

export const pushSubscriptions = pgTable('push_subscriptions', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  userId: text('user_id').notNull(),
  endpoint: text('endpoint').notNull(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('push_endpoint').on(t.endpoint)])

export const ingestReceipts = pgTable('ingest_receipts', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  requestId: text('request_id').notNull(),
  response: jsonb('response').$type<Record<string, unknown>>().notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('ingest_request').on(t.tenantId, t.requestId)])

export const briefs = pgTable('briefs', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  kind: text('kind').notNull(),
  briefDate: text('brief_date').notNull(),
  body: text('body').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
})

export const briefDismissals = pgTable('brief_dismissals', {
  briefId: text('brief_id').notNull(),
  userId: text('user_id').notNull(),
  dismissedAt: ts('dismissed_at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.briefId, t.userId] })])

export const quotes = pgTable('quotes', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  body: text('body').notNull(),
  tone: text('tone'),
  attribution: text('attribution'),
  active: boolean('active').notNull().default(true),
  createdAt: ts('created_at').notNull().defaultNow(),
})

export const watchBriefs = pgTable('watch_briefs', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  businessId: text('business_id').notNull(),
  watch: text('watch').notNull(),
  weekOf: text('week_of').notNull(),
  briefText: text('brief_text').notNull().default(''),
  actions: jsonb('actions').$type<string[]>().notNull().default([]),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('watch_brief').on(t.tenantId, t.businessId, t.watch, t.weekOf)])

export const watchItems = pgTable('watch_items', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  businessId: text('business_id').notNull(),
  watch: text('watch').notNull(),
  category: text('category'),
  title: text('title').notNull(),
  summary: text('summary').notNull().default(''),
  sourceUrl: text('source_url'),
  foundDate: text('found_date'),
  externalId: text('external_id'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('watch_items_external').on(t.tenantId, t.externalId)])

export const deskStates = pgTable('desk_states', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  itemKey: text('item_key').notNull(),
  state: text('state').notNull(),
  snoozeUntil: ts('snooze_until'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('desk_state_key').on(t.tenantId, t.itemKey)])

export const gatewayStatus = pgTable('gateway_status', {
  tenantId: text('tenant_id').primaryKey(),
  mode: text('mode'),
  serverStatus: text('server_status'),
  deviceStatus: text('device_status'),
  lastSeen: ts('last_seen'),
  detail: text('detail'),
  checkedAt: ts('checked_at'),
})
