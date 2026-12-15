# Wrapping Talos for Android

The installed product today is the PWA. A Play Store listing can come later without moving the data.

## Trusted Web Activity

A TWA is the smaller step. Bubblewrap (or PWABuilder) points a thin Android shell at the deployed origin.

- The origin in `APP_URL` must be the Digital Asset Links origin. Host `/.well-known/assetlinks.json` for the package name you choose. Talos does not generate that file, because the package name is a store decision.
- `display: standalone` and a maskable icon are already the direction of `public/manifest.webmanifest`. Add 192 and 512 PNG icons before you submit. The SVG icon is enough for the browser.
- Cookie sessions survive inside the TWA because it is the same origin. The device PIN stays in this origin’s storage.
- Web Push needs the VAPID keys and a granted notification permission. A TWA does not add a second push channel.
- SMS stays in the separate gateway app. The TWA does not read the SIM.

## Capacitor

Use Capacitor when you need a native permission the browser will not give you, such as becoming the SMS gateway yourself. That is a different product. This codebase assumes the gateway is a separate app, which keeps the SMS permission off the command center.

If you wrap it:

- Set `server.url` only for development. A store build should bundle `dist`.
- Keep the API on the same origin, or you will have to redesign the cookie. The session cookie is `SameSite=Lax` and `HttpOnly`.
- Do not put `TOKEN_ENCRYPTION_KEY`, the SMS password, or bot keys in the Android package. They stay on the server.
- The tenant id is already on every row, so a later multi-user build does not require a new schema. There is no invite screen yet.

## What not to do

Do not ship the demo seed, `DEV_LOGIN`, or `DEMO_AUTOREPLY` in a store build. Production already refuses those flags. Do not request SMS permission in the command-center package while the gateway app is the thing that sends.
