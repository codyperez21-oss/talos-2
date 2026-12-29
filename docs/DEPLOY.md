# Deploy Talos

The site is GitHub Pages. The API and the database are one Supabase project. Netlify is not the host. There is no n8n.

Two builds exist:

| Build | Command | What it is |
|---|---|---|
| Static demo | `npm run build:demo` | The whole app, including the API and a seeded database, runs in the browser. No secrets. No network calls to Talos, Supabase, Resend, or the phone. |
| Live site | `npm run build:pages` | The same React app, calling `VITE_API_URL`. The API is the Supabase function. |

GitHub Actions publishes the demo until you set the repository variable `PAGES_MODE` to `live`. Both workflows run on `main` and when you start them by hand. Pushing any other branch does not deploy.

The Pages project URL is `https://codyperez21-oss.github.io/talos-2/`. The base path is `/talos-2/`. If the GitHub repository is not named `talos-2`, change `PAGES_BASE` and `DEMO_BASE` in `.github/workflows/pages.yml`, and change `APP_URL` below to match.

## 1. Create the Supabase project

Create an empty project. Do not turn on the Data API for the browser. The tables get row security with no policies, and `anon` / `authenticated` have no grants. The function connects as the database owner, which bypasses row security. The service role key never goes in the browser or in git.

In **Project Settings → Database → Connection string**, choose the **Transaction pooler** (port **6543**). The user looks like `postgres.<project-ref>`. Copy the URI. It already has `sslmode=require`. The code connects with `prepare: false`, which that pooler requires.

## 2. Function secrets

**Edge Functions → Secrets**, or the CLI. These are server-side only.

| Name | Value |
|---|---|
| `DATABASE_URL` | The pooler URI from step 1 |
| `TOKEN_ENCRYPTION_KEY` | 32-byte base64. `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` |
| `APP_URL` | `https://codyperez21-oss.github.io/talos-2` with no trailing slash |
| `RESEND_API_KEY` | From Resend, after the from-domain is verified |
| `EMAIL_FROM` | A sender on that domain, for example `Talos <hello@your-domain>` |
| `TICK_SECRET` | `openssl rand -hex 32` |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Optional. `npx web-push generate-vapid-keys` |

`SUPABASE_URL` is already present on the function. The function sets `API_PUBLIC_URL` from it (`https://<ref>.supabase.co/functions/v1/api`) unless you set `API_PUBLIC_URL` yourself. Webhook registration uses that, so the phone calls the function and not GitHub Pages.

Gateway username, password, and signing key are not function secrets. After you can sign in, Settings stores them encrypted with `TOKEN_ENCRYPTION_KEY`.

Leave `DEV_LOGIN`, `DEV_EXPOSE_LINKS`, and `DEMO_AUTOREPLY` unset. The function forces `NODE_ENV=production` and `CROSS_SITE_COOKIES=1` in memory (it does not write `process.env`), so those stay refused.

Generate the encryption key on your own machine. Do not commit it.

## 3. Auth

Talos keeps its own magic link, passkey, and device PIN. Supabase Auth is not used, so there is no second user table and the session tests stay the ones already in the repo.

The magic-link email is the existing Resend call (`RESEND_API_KEY` and `EMAIL_FROM`). Supabase Auth SMTP only sends mail for Supabase Auth users, which this app does not create. If Resend is unset, the link is stored and not emailed, and production does not print it.

Pages and the function are different sites, so a cookie set on `supabase.co` is not sent from `github.io`. Safari and iOS also drop that third-party cookie. The function returns the session token in the login JSON. The Pages build stores it in `localStorage` and sends `Authorization: Bearer`. The server stores only a SHA-256 hash. A remembered device stays valid for 180 days and slides forward when it is used. Sign out this device, revoke a device in Settings, or Sign out everywhere. The token is not a Supabase key. Bot keys still start with `talos_` and are not accepted as a session.

After this change, apply `supabase/migrations/20261229021010_remembered_devices.sql` and redeploy the `api` function. Then rebuild the Pages site so the browser keeps the device token across reloads.

## 4. Put the code on GitHub

Create the public repository `codyperez21-oss/talos-2` and push this branch's files to it (the `main` branch once you are ready for Actions to publish). This Origin branch is not that GitHub repository.

In the GitHub repository:

1. **Settings → Pages → Build and deployment → Source: GitHub Actions.**
2. **Settings → Secrets and variables → Actions → Variables**
   - `PAGES_MODE` = `demo` until `/api/health` on the function answers. Then `live`.
   - `VITE_API_URL` = `https://<project-ref>.supabase.co/functions/v1/api` with no trailing slash. Required once `PAGES_MODE` is `live`. The demo build ignores it.
3. **Settings → Secrets and variables → Actions → Secrets**
   - `SUPABASE_ACCESS_TOKEN` from https://supabase.com/dashboard/account/tokens
   - `SUPABASE_PROJECT_REF` the project ref
   - `SUPABASE_DB_PASSWORD` the database password. `supabase db push` needs it. The function does not.

`pages.yml` builds `dist-demo` or `dist-pages`, uploads that folder, and deploys Pages. `supabase.yml` links the project, runs `supabase db push`, and runs `supabase functions deploy api --no-verify-jwt`.

JWT verification on the function stays off (`verify_jwt = false` in `supabase/config.toml`, and the deploy flag). If it were on, the browser would need the anon key. The app's own session and `talos_` keys are the authorization. Confirm in the dashboard that **Enforce JWT** is off for the function named `api`.

You can do the same two deploys from a machine instead of Actions:

```bash
npx supabase login
npx supabase link --project-ref <project-ref> --password <database-password>
npx supabase db push
npx supabase functions deploy api --no-verify-jwt --project-ref <project-ref>
npx supabase secrets set \
  DATABASE_URL='postgresql://postgres.<project-ref>:PASSWORD@aws-0-<region>.pooler.supabase.com:6543/postgres?sslmode=require' \
  TOKEN_ENCRYPTION_KEY='...' \
  APP_URL='https://codyperez21-oss.github.io/talos-2' \
  RESEND_API_KEY='...' \
  EMAIL_FROM='Talos <hello@your-domain>' \
  TICK_SECRET='...'
```

A Supabase MCP connection to the new project can run the SQL in `supabase/migrations/` and set secrets the same way. Do not put `DATABASE_URL`, the service role, or the anon key in the frontend or in GitHub Actions except the three secrets above.

## 5. Turn on the five-minute tick

`supabase/migrations/20261215120004_tick.sql` enables `pg_cron` and `pg_net`, creates `public.tick_config`, and schedules `talos-tick` every five minutes. The job does nothing until `function_url` is set.

If that migration errors because the extensions are not available, enable **pg_cron** and **pg_net** under **Database → Extensions** and run `supabase db push` again.

Then set the URL and the same secret as the `TICK_SECRET` function secret. The path is `/api/internal/tick` on the function, which is `/api/api/internal/tick` in the public URL because the function name is already `api`:

```sql
update public.tick_config
set function_url = 'https://<project-ref>.supabase.co/functions/v1/api/api/internal/tick',
    secret = '<the TICK_SECRET value>'
where id = 'default';
```

The header is `X-Talos-Tick`. A wrong or empty secret gets HTTP 401 and nothing is released.

If the extensions cannot be enabled, use **Edge Functions → Schedules** on the function `api` instead: every five minutes, `POST` with header `X-Talos-Tick: <TICK_SECRET>`. The schedule path still has to reach `/api/internal/tick`.

## 6. CORS and the bot URL

The function allows `https://codyperez21-oss.github.io`, any `http://localhost` port, and any `http://127.0.0.1` port. Extra origins go in the function secret `CORS_ORIGINS` as a comma-separated list.

Health check: `GET https://<project-ref>.supabase.co/functions/v1/api/api/health` returns HTTP 200 `{ "ok": true, "service": "talos", "ready": true, "missing": [] }` once the function secrets above are set. Before they are set it still returns HTTP 200, with `ready: false` and the missing names in `missing`. It does not open the database.

Bot base URL: `https://<project-ref>.supabase.co/functions/v1/api/api/v1`

These paths are the same as before:

- `POST /ingest` and `POST /grok-ingest`
- `GET /decisions` and `GET /grok-decisions`
- `GET /bot-messages` and `GET /grok-bot-messages`
- `GET /clients` and `GET /grok-rvltn-clients`
- `POST /grok-ack`
- `POST /sms/webhook`

Mint keys from Settings after you are signed in on the live site. The static demo refuses to mint keys. Point each bot at the base URL above and send `X-Ingest-Key`.

## 7. First sign-in

The live database starts empty. The function does not migrate and does not seed. `db push` is the schema. To load the demo workspace once, from a trusted machine:

```bash
SEED_CONFIRM=yes DATABASE_URL='postgresql://postgres.<project-ref>:PASSWORD@aws-0-<region>.pooler.supabase.com:6543/postgres?sslmode=require' npm run seed
```

That creates `cody@example.com` and writes API keys to `.demo-keys` on that machine. Do not commit that file. Request a magic link for that mailbox after Resend is set. Without Resend, the link is not emailed and production will not show it.

## 8. Switch Pages from the demo to the live API

1. Confirm `GET {VITE_API_URL}/api/health` returns ok.
2. Set the repository variable `PAGES_MODE` to `live`.
3. Run the Pages workflow (push to `main`, or **Actions → Pages → Run workflow**).

Until that variable is `live`, `main` publishes the static demo, so the site works before the database exists.

## Check the builds locally

Demo, then a plain static server. The site has to be under `/talos-2/`, not at the server root. Python does not apply `404.html`; GitHub Pages does. Opening `/talos-2/` and clicking around is enough for a local check.

```bash
npm run build:demo
mkdir -p /tmp/talos-static
ln -sfn "$PWD/dist-demo" /tmp/talos-static/talos-2
python3 -m http.server 4173 --directory /tmp/talos-static
```

Open `http://127.0.0.1:4173/talos-2/`. **Open the demo** signs in as `cody@example.com`. **Reset demo** wipes the browser database and loads the seed again.

Live frontend, pointed at a function that is already up:

```bash
VITE_API_URL='https://<project-ref>.supabase.co/functions/v1/api' PAGES_BASE=/talos-2/ npm run build:pages
```

`npm run build` is still the local production bundle at `/`, with no in-browser database. `npm run dev` is unchanged: Vite on port 5173, the API on port 8787.
