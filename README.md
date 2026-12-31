# Talos

A personal command center. One queue for everything that needs a decision, one path for a client text, and a separate workspace for every business.

The wordmark, the businesses, the bots, the rates, and the quiet hours are data. Nothing about a particular person or company is compiled into the client.

## Stack

- Vite, React, and a service worker. The site is a PWA.
- [Hono](https://hono.dev) serves the API. The same app runs on Node locally and as a Supabase Edge Function in production. The browser demo build runs that same app inside the page, on PGlite.
- Drizzle ORM and Postgres. Production is a Supabase database. Set `DATABASE_DRIVER=neon` only if `DATABASE_URL` is a Neon websocket string. Local development and the test suite use PGlite, so there is no database to start. Auth stays in this app: magic link, passkey, and a device PIN.
- SMS leaves through the open-source [SMS Gateway for Android](https://docs.sms-gate.app) by capcom6, in **cloud** mode. A function on Netlify cannot open a socket to a phone on a home network, so local mode is not the deployment path.

There is no n8n.

## Run it locally

```bash
npm install
cp .env.example .env
npm run dev
```

Open http://localhost:5173. With `DEV_LOGIN=1` the sign-in page has **Open the demo**. The seeded mailbox is `cody@example.com`. The first seed writes bot API keys to `.demo-keys` and prints them once. That file is gitignored.

`npm test` covers approval-to-ledger, the hash check, quiet hours, ingest validation, workspace isolation, magic-link reuse, a wrong PIN, and rate limiting.

## Hosting

The public site is GitHub Pages. The API and the database are a Supabase project. Netlify is not the host, and there is no n8n. The exact steps, the secrets, and the demo-versus-live switch are in [docs/DEPLOY.md](docs/DEPLOY.md).

Leave `DEV_LOGIN`, `DEV_EXPOSE_LINKS`, and `DEMO_AUTOREPLY` unset. All three are refused when `NODE_ENV` is `production`. The Edge Function sets that itself.

`netlify.toml` is left in the repo from an earlier plan. Nothing deploys from it.

Sign in once on a device with a magic link (Resend) or a passkey. That browser keeps a remembered device token for 180 days and renews it on use, including reloads and a home-screen launch. Settings lists remembered devices, can revoke one, and can sign out everywhere. A device PIN is optional and is not a second account password. Schema changes are applied with `supabase db push`, not on the first request.

## Environment

| Name | Required | What it does |
|---|---|---|
| `DATABASE_URL` | Production | Supabase transaction-pooler URI (port 6543). `DATABASE_DRIVER=neon` keeps the Neon websocket driver |
| `TOKEN_ENCRYPTION_KEY` | Production | 32-byte base64 key for secrets at rest |
| `APP_URL` | Yes | Public origin, no trailing slash |
| `RESEND_API_KEY`, `EMAIL_FROM` | To email magic links | Without them, development can show the link on the page |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | For Web Push | `npx web-push generate-vapid-keys` |
| `CALENDAR_WEBHOOK_URL`, `CALENDAR_WEBHOOK_SECRET` | No | Optional fan-out when an appointment is approved |
| `DEV_LOGIN`, `DEV_EXPOSE_LINKS`, `DEMO_AUTOREPLY` | Local only | Refused in production |
| `SEED_ON_BOOT` | Local | Loads the fake demo when the database is empty |
| `SEED_CONFIRM` | Only to seed production | Must be `yes`, and you should not need it |

SMS username, password, signing key, and the Hermes wake URL are not environment variables. They are saved from Settings, encrypted, and never sent back to the browser.

## SMS gateway, on the phone

Use cloud mode.

1. Install SMS Gateway for Android (the capcom6 app) from its releases, F-Droid, or the Play Store. Grant it SMS permission. Leave the phone able to reach the internet.
2. On the app **Home** screen, turn on **Cloud Server**, not Local Server, then tap **Start Service**. If the phone is not registered yet, confirm the default Sign Up tab. The username and password appear on that same Home screen, in the Cloud Server section. Copy both.
3. In Talos Settings, save the SMS username and password. Check health. Until those are saved, Check health says `Texting isn't connected yet, add the gateway in Settings`.
4. In the Android app, open Settings → Webhooks and copy the **Signing Key**. Paste it into Talos as the webhook signing key. Talos checks `HMAC-SHA256(raw body + X-Timestamp)` against `X-Signature`, and it rejects a timestamp more than five minutes off.
5. Press **Register webhooks** in Talos Settings. That registers the delivery webhooks `sms:sent`, `sms:delivered`, and `sms:failed`, plus `system:ping`, to `{API_PUBLIC_URL}/api/v1/sms/webhook` when that variable is set, and otherwise to `{APP_URL}/api/v1/sms/webhook`. On Supabase the function sets `API_PUBLIC_URL` from `SUPABASE_URL`, so the phone calls the function and not the Pages site.
6. Put your own number on the user record (the seed does this for the demo). **Send test to myself** sends one fixed sentence, `Talos gateway test. No client message was sent.` It is ledgered, it skips quiet hours, and it is not a client text.

Client texts have one path. A draft is approved, the server waits out the undo window, it re-checks the SHA-256 of the exact approved bytes, it writes a ledger row as `queued`, and only then does it call the gateway. Delivery webhooks move that row through `sent` and `delivered`. A failure comes back to Today. Quiet hours are 08:00 inclusive to 21:00 exclusive in the tenant timezone. Outside that window the text waits for the next morning and nothing is handed to the phone.

## How a bot connects

Mint one key per bot. Sign in, open Settings, and press **New {bot} key**. The live token is shown once. Copy it then. Talos stores only the SHA-256 hex digest of the full token in `api_keys.hash`, plus a short `prefix` for the Settings list. The raw key is not written to the database, logs, or git.

Every bot key starts with `talos_`. The mint format is `talos_<prefix>_<secret>`: `prefix` is 8 hex characters and `secret` is 24 random bytes in base64url. A request authenticates with `X-Ingest-Key: talos_…` or `Authorization: Bearer talos_…`. The API hashes the presented value and looks up that digest. A missing, revoked, or non-`talos_` value is HTTP 401. The old Talos ingest key does not work here.

Scopes live in `api_keys.scopes`:

- `ingest` is the default for a bot that belongs to one workspace. The key can write and read only that bot's businesses (`business_ids`).
- `coordinator` is the default when the bot is marked coordinator (Hermes). A coordinator key can see every workspace. Use one coordinator key for Hermes, and a separate key for Apollo, Endeavour, Pheme, or any other bot that posts on its own.

Revoke a key from Settings when a bot is retired. Mint a replacement rather than sharing one key across bots. RVLTN practice data and Replete RX outreach data stay in separate workspaces, and a scoped key cannot cross that line.

Base URL: `{API_PUBLIC_URL}/api/v1` in production, which is `https://<project-ref>.supabase.co/functions/v1/api/api/v1`. Locally, with no `API_PUBLIC_URL`, it is `{APP_URL}/api/v1`.

The previous paths still answer, so a bot can switch by changing host and key:

- `POST /api/v1/ingest` and `POST /api/v1/grok-ingest`
- `GET /api/v1/decisions` and `GET /api/v1/grok-decisions`
- `POST /api/v1/grok-ack` for the old send-ack body `{ "items": [{ "decision_id", "result", "note" }] }`
- `GET /api/v1/bot-messages` and `GET /api/v1/grok-bot-messages`
- `GET /api/v1/clients` and `GET /api/v1/grok-rvltn-clients`

`POST /grok-ingest` accepts the old envelope `{ "request_id", "source", "items": [...] }` as well as `events`, a plain array, or a single event. Apollo may still send `lead_upsert`, `lead_event` with `event_type`, `external_id`, `lead_reopen`, `draft_ready` with `to_email`, `reply_received`, `weekly_report`, and `decision_ack`. A draft or lead upsert cannot use an address in `blocked_addresses`. Weekly reports reject more than 15 action items. Soft corrections come back in `alerts[]`.

Apollo lead upserts omit `status` and empty fields. Talos keeps the existing status and details. Apollo drafts may omit `draft_id`; Talos derives a stable id from the lead. After Cody approves, `GET /grok-decisions` returns one item per clinic with `decision_id`, `lead_id`, `batch_id`, `draft_hash`, and `decision` of `approve_outreach` or `send_followup`. Apollo acks each sent email on its own. The Apollo contract is in [docs/API.md](docs/API.md).

`GET /grok-decisions` returns Talos 2 decisions that are still `open`. Rows stored as `legacy_pending` stay off that feed, so a bot is not asked to send them. Approvals stay with Cody. Talos does not send outreach email.

The review queue (`/grok-review-requests`, `/grok-review-result`) is retired and is not mounted.

The contract, including `dry_run`, `request_id`, `rejected[]`, and `alerts[]`, is in [docs/API.md](docs/API.md) and [docs/openapi.yaml](docs/openapi.yaml).

Chat with Hermes posts into the same bot-message queue. If a wake URL and secret are saved in Settings, the server POSTs `{ "event": "bot_message.created", "id", "to", "created_at" }` with `X-Talos-Signature`. The message text is not in that ping. Hermes still has to poll and ack. Until `bot_message_ack`, the message stays `queued`.

## Import the old tables

Export CSV or JSON yourself. Talos never asks for the old Supabase or n8n keys.

```bash
npm run import -- --file=export.json --business=rvltn
npm run import -- --file=export.json --business=rvltn --commit
npm run import -- --file=clients.csv --kind=clients --business=rvltn --commit
```

JSON may contain `clients`, `sessions`, `packages`, `clinics`, `leads`, and `payments`. Rows match on an external id, so running it twice updates instead of duplicating. The default is a dry run. The same import is on the Settings page, with a dry run and a commit button. Pick the workspace with `businessSlug` (`rvltn` and `replete` in the demo). A practice export and an outreach export do not land in the same workspace.

## What is deliberately not here

- Approving an appointment stores the session in Talos even if the optional calendar webhook fails. The address is not sent to bots. Talos is the source of truth for the booking.
- Talos does not send outreach email. The outreach bot sends, then reports `email_sent`. A body that does not match the approved hash is stored as a failure and shown in the queue.
- A trading snapshot can still be stored for the historical book. A payload that tries to place an order is rejected. Talos has no trading page and no order button.
- Until SMS credentials are saved, production refuses the send. The text stays unsent, Approvals shows it as failed with `Texting isn't connected yet, add the gateway in Settings`, and Check health says the same. Tests and the demo build still use the in-memory stand-in.
- Web Push does nothing until VAPID keys exist. The notification body is generic and does not include the message or a phone number.
- There is no invite screen yet. Every row is already scoped by tenant, so a second member is a data change rather than a rewrite.
- `DEMO_AUTOREPLY` writes a stand-in reply so chat is visible before Hermes is connected. Turn it off when the wake webhook is live.

## A later Play Store build

The PWA is the product. Notes for wrapping it as a Trusted Web Activity or with Capacitor are in [docs/MOBILE.md](docs/MOBILE.md).
