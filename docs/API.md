# Bot API

Base URL `{API_PUBLIC_URL}/api/v1` when the API is the Supabase function (`https://<project-ref>.supabase.co/functions/v1/api/api/v1`). Locally it is `{APP_URL}/api/v1`. Authenticate with `X-Ingest-Key: talos_…` or `Authorization: Bearer talos_…`. A key is minted in Settings, shown once, and stored as a hash. Each key is bound to one bot. A coordinator key can see every workspace. Any other key can see only the businesses it was given.

The same routes exist with the previous names: `/grok-ingest`, `/grok-decisions`, `/grok-bot-messages`, `/grok-rvltn-clients`. Send acks from the old bots also post to `/grok-ack`.

Rate limit on ingest is 60 requests a minute per key. A limited call returns HTTP 429.

## `POST /ingest`

The body is one event, an array of up to 100 events, `{ "events": [], "request_id": "", "dry_run": false, "test": false }`, or the old envelope `{ "request_id": "", "source": "", "items": [] }`. The same `request_id` is idempotent for every envelope.

A malformed body is HTTP 400. A well-formed body is HTTP 200 even when individual events are rejected:

```json
{ "accepted": 0, "duplicates": 0, "skipped": 0, "rejected": [], "alerts": [], "request_id": "" }
```

`rejected[]` is `{ index, type, error, id }`. `alerts[]` is `{ index, type, message }` and means the event was stored with a correction. `dry_run: true` validates inside a transaction and rolls it back. Nothing is stored and nothing is pushed. The same `request_id` returns the original response and does not apply again. `test: true`, or a draft id that starts with `Test`, is stored and hidden from the queue, the decision feed, and push.

### Events

`rvltn_text_draft_ready`. `draft_id` matches `[A-Za-z0-9_.:-]{1,60}`. `recipient_mode` is `single` (default) or `group`. Single needs `client_id` and forbids `client_ids`. Group needs 2 to 10 distinct ids. `thread_ref` is required. `draft_text` is required, at most 1600 characters, and must not contain a phone, an email, or the client’s full name. `draft_hash` is the SHA-256 of the exact UTF-8 bytes. Omit it and Talos fills it in (`hash_computed`). `day_after_checkin` appends the business review line when that client has at most one completed session, and the hash has to match the text after that append. `expires_at` is optional, must carry a timezone offset, and must be in the future and within 7 days.

`card_withdrawn` (alias `rvltn_text_draft_withdrawn`). Only a still-pending draft. `reason` is required. `source` is the bot slug. A withdrawal has to be the whole request. A mixed batch rejects every event with `withdrawal_must_be_alone`.

`rvltn_appointment_proposed`. `proposal_id`, `client_id`, `start` with an offset. `end` is optional. `session_type` is `training` or `recovery`. `location` is optional. The decision feed later carries `location_source` and never the address.

`draft_ready`. An outreach email draft. The recipient is the lead. An `email` or `to` field on the event is rejected with `recipient_is_lead_record`. `to_email` is accepted and must match the lead. A blocked lead address, or a blocked `to_email`, is rejected with `blocked_address`. The lead key may be `lead_external_id` or `external_id`. `draft_id` is optional. When Apollo omits it, Talos uses a stable id derived from the lead external id. `batch_label` is stored as the batch name and shown on the approval card. The same draft text retried is a duplicate. Changed text clears the previous approval and needs Cody to approve again.

`email_sent`. The bot already sent. Talos records it. `draft_id` is optional. When Apollo omits it, Talos matches the lead's approved outreach draft. If the body hash does not match the approved hash, the draft is marked failed and the queue shows it. The send is still stored, so a mismatched send is visible.

`reply_received`, `lead_reopened` (alias `lead_reopen`), `lead_created`, `lead_updated`, `lead_upsert`, `status_change`. A `lead_event` with `event_type` is treated as that event. `lead_reopen` needs `new_email`, `reason`, an `http` or `https` `source_url`, and `old_email`. The old address is written to `blocked_addresses`. A lead upsert cannot set `public_email` to a blocked address. Status is server-owned: an upsert that omits `status` keeps the existing status, including `unsubscribed`, `bounced`, and `do_not_contact`. Omitted or empty fields are left unchanged. `hot_opportunity` and `call_ready` mark the lead as needing a decision and can raise a push. The push text does not include the message or an address.

`social_batch_ready`. Replaces items while the batch is still pending.

`weekly_report`. `title`, `summary`, `metrics` (numbers), `action_items`, `upcoming`, `week_of` as `YYYY-MM-DD`. More than 15 action items is rejected. A missing title or summary, a missing item id, or `preview_text` used as `text`, is stored and reported in `alerts[]`. A decided action item is kept (`item_kept`).

`decision_ack`. `{ "type": "decision_ack", "decision_id": 6000000008, "status": "done", "note": "" }`. Status is `done`, `failed`, `in_progress`, or `skipped`. `applied` maps to `done` and `ignored` maps to `skipped` (`legacy_status_mapped`). One ack removes the decision from the feed, including `in_progress`. A second ack is a duplicate.

`bot_message_ack`. `{ "type": "bot_message_ack", "message_id": "", "status": "done", "reply": "", "note": "" }`. Polling does not change status. The message stays `queued` until this ack.

`trading_snapshot`. Display only. Keys named `place_order`, `submit_order`, `new_order`, or `live_trading` are rejected with `paper_only`.

`morning_brief`. `{ "type": "morning_brief", "date": "YYYY-MM-DD", "body": "…" }`. Upserts the morning brief for that date. A coordinator or a practice-scoped key may post it.

`session_notes_submitted`. Coordinator only. `{ "type": "session_notes_submitted", "session_id": "…", "focus_tag": "Mobility" }`. Records that notes were submitted. The note text is not accepted and is never stored.

`revenue_snapshot`. Outreach workspaces only. Any other kind is `revenue_workspace_only`. Unknown clinic is `unknown_clinic`. A key that cannot see the named business is `business_required`.

```json
{
  "type": "revenue_snapshot",
  "business": "replete",
  "source": "everest",
  "clinic_external_id": "demo-clinic-lumen",
  "period": "2026-12",
  "gross": 12000,
  "commission": 1800,
  "currency": "USD",
  "as_of": "2026-12-14T15:00:00-05:00"
}
```

`gross` and `commission` are dollars. Talos stores `Math.round(dollars * 100)` cents and rejects a value with more than two decimal places. `source` is a short lowercase slug (`everest`, `path`, …). `period` is `YYYY-MM`. `as_of` must carry `Z` or a numeric offset and may be in the past. The same clinic, source, and period upsert: identical cents, currency, and `as_of` are a duplicate; a changed number is stored and alerted as `snapshot_updated`. Share groups are house data, not an ingest event. The partner share is `round(commissionCents * partnerPercent / 100)` once on the clinic's summed commission for that month. Mine is the remainder. A clinic with no group has a partner share of zero. The month view is the latest snapshot for that period, not a sum of days.

A coordinator may name `business` (the slug) when more than one workspace of that kind exists. A scoped key that names the wrong kind is `business_required`.

## `GET /decisions`

Returns the open decisions and stamps `picked_up_at` on the first read. `GET /grok-decisions` is the same feed. Rows with status `legacy_pending` are omitted, so they are not sendable. `weekly_action_decisions` is the same list as `weekly_decisions`. Arrays:

- `weekly_decisions` from `4000000001`
- `social_decisions` from `5000000001`
- `rvltn_decisions` from `6000000001`
- `outreach_decisions` from `7000000001`
- `decisions`, the same items together

An approved single-recipient text does not emit `approve_rvltn_text`. After the send attempt Talos emits `rvltn_text_result` (`handed_to_gateway` or `not_sent`). Group approvals and holds of any mode emit `approve_rvltn_text`. A hold carries no `draft_text`. Rejecting a text is local. It does not add a decision, so an older bot is not asked to send it.

## Apollo contract

Apollo is the Replete RX outreach bot. It uses the old envelope and the `/grok-*` paths.

`POST /grok-ingest` lead upsert, no status, empty fields omitted:

```json
{ "request_id": "…", "source": "apollo", "items": [{ "type": "lead_upsert", "external_id": "clinic-1", "practice_name": "Harbor Clinic", "public_email": "front@harbor.example" }] }
```

`POST /grok-ingest` draft, no `draft_id`:

```json
{ "type": "lead_event", "event_type": "draft_ready", "external_id": "clinic-1", "occurred_at": "2026-12-31T12:00:00-05:00", "summary": "Intro draft", "draft_text": "…", "to_email": "front@harbor.example", "batch_id": "batch-1", "batch_label": "Thursday Tampa" }
```

After Cody approves the exact draft hash in Talos, `GET /grok-decisions` returns one sendable item per clinic:

```json
{ "decision_id": 7000000001, "lead_id": "clinic-1", "batch_id": "batch-1", "draft_hash": "…", "decision": "approve_outreach" }
```

A follow-up batch uses `decision: "send_followup"`. Unapproved, rejected, and redraft decisions are not sendable. `legacy_pending` rows stay hidden.

Apollo reports the send, then acks that clinic only:

```json
{ "type": "lead_event", "event_type": "email_sent", "external_id": "clinic-1" }
```

```json
{ "items": [{ "decision_id": 7000000001, "result": "applied", "note": "sent" }] }
```

Acking one clinic leaves the rest of the batch open. A sent email does not come back on the next poll.

`approve_rvltn_appointment` with `applied: true` means the session already exists. Do not create another. Times are UTC. `location_source` is `proposal`, `edited`, `client_address_on_file`, or `none`.

## `POST /grok-ack`

Old send acks. Body `{ "items": [{ "decision_id", "result", "note" }] }`, or one such object. `result` is `applied`, `failed`, or `ignored`. `applied` maps to `done` and `ignored` maps to `skipped`. The same `request_id` returns the original response. Apollo acks one clinic decision at a time. That ack does not close the other clinics in the same batch.

## `GET /bot-messages`

`?limit=50` and optional `?to=`. Returns `{ messages: [{ id, to, text, status, client_msg_id, created_at }] }` for rows still `queued`. Each row also carries `public_id`, `to_bot`, and `body` for the old poller. A coordinator sees every queued message. Another key sees messages addressed to its own bot. Ack with `bot_message_ack` (`message_id`, or `id` / `public_id`). Polling does not change status.

## `GET /clients`

Practice clients only, as `{ clients: [{ id, name, phone, status }] }`, sorted by name. `status` is `active` (an active package), `repeat` (active person, no active package, at least one completed session), or `inactive`. Query `status` and `limit` (1 to 200, default 200). An outreach key receives an empty list. Leads are never in this feed.

## Wake webhook

When Cody sends a chat message and a wake URL is configured, Talos POSTs:

```json
{ "event": "bot_message.created", "id": "…", "to": "hermes", "created_at": "…" }
```

Header `X-Talos-Signature` is `sha256=` plus HMAC-SHA256 of the raw body, keyed with the saved secret. The message body is not included. Fetch it from `GET /bot-messages`.

Session notes use the same URL, secret, and both signature headers. The body is `{ "type": "session_note", "event": "session_note.submitted", "session_id", "client_id", "client_name", "session_date", "session_type", "focus_tag", "note", "submitted_at" }`. Talos does not store `note`. After Hermes hands the note to Chiron, record the submission with `POST /api/v1/sessions/:id/notes-submitted` `{ "focus_tag": "Mobility" }` or the `session_notes_submitted` ingest event.

## Client texts

Day-after check-ins are created as pending drafts and send only after approval. Day-before confirmations send automatically by default, still through the same hash, quiet-hours, and ledger path, and only between 8 AM and 9 PM America/New_York. Set the practice config `auto_send_day_before` to `false` to keep confirmations as drafts.

## Calendar

Hermes mirrors appointments to the practice calendar. Talos records `rvltn_session_changed` on the decision feed when a session is created, moved, completed, canceled, or marked no-show, with `client_name`, `location`, `status`, and a color hint (`training` red, `recovery` green). The optional `CALENDAR_WEBHOOK_URL` remains a secondary fan-out on appointment approval. Do not run a second writer against the same calendar.

## SMS delivery webhook

`POST /api/v1/sms/webhook` is called by the gateway, not by a bot. It requires the signing key from Settings. Unknown message ids return 200 so the gateway stops retrying. The body is never written to logs.
