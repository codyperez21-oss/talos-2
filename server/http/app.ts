import { Hono } from 'hono'
import { timingSafeEqual } from 'node:crypto'
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server'
import type { Db } from '../db.ts'
import {
  consumeMagicLink, destroyAllSessions, destroySession, deviceLabel, hitLimit, listRememberedDevices,
  lockSession, loginOptions, loginPasskey, openSession, registerPasskey, registrationOptions,
  revokeRememberedDevice, savePin, SESSION_TTL_MS, startMagicLink, unlockWithPin, userByEmail,
} from '../domain/auth.ts'
import { demoSignInAllowed, exposeLinksAllowed, isDemoBuild, logInfo, sha256Hex } from '../lib.ts'
import { missingRuntimeSecrets, readRuntimeEnv } from '../runtime-env.ts'
import { runTick } from '../domain/tick.ts'
import { tenants, users } from '../schema.ts'
import { eq } from 'drizzle-orm'
import { registerBotRoutes } from './bot.ts'
import { authPayload, clearSessionCookie, csrfOk, currentUser, deviceId, gatewayFor, readSessionToken, writeSessionCookie } from './context.ts'
import { registerUiRoutes } from './ui.ts'

export function createApp(getDb: () => Promise<Db>): Hono {
  const app = new Hono()
  app.onError((error, c) => {
    logInfo('http.error', { name: error.name })
    return c.json({ ok: false, error: 'server' }, 500)
  })

  app.get('/api/health', (c) => {
    const missing = missingRuntimeSecrets()
    return c.json({ ok: true, service: 'talos', ready: missing.length === 0, missing })
  })

  app.get('/api/public/brand', async (c) => {
    const db = await getDb()
    const tenant = (await db.select().from(tenants).limit(1))[0]
    return c.json({
      productName: tenant?.productName ?? 'Talos',
      tagline: tenant?.tagline ?? '',
      devLogin: demoSignInAllowed(),
      demo: isDemoBuild(),
    })
  })

  app.post('/api/auth/magic', async (c) => {
    if (!csrfOk(c)) return c.json({ ok: false, error: 'forbidden' }, 403)
    const db = await getDb()
    const body = await c.req.json().catch(() => null) as { email?: string } | null
    const email = body?.email?.trim().toLowerCase() ?? ''
    const limited = await hitLimit(db, `magic:${sha256Hex(email)}`, 8, 15 * 60 * 1000)
    if (!limited.ok) return c.json({ ok: true, retryAfter: limited.retryAfter })
    const started = email.includes('@') ? await startMagicLink(db, email) : null
    const payload: { ok: true; devLink?: string } = { ok: true }
    if (started && exposeLinksAllowed()) payload.devLink = `${readRuntimeEnv('APP_URL') ?? 'http://localhost:5173'}/login#${started.token}`
    if (started && !isDemoBuild() && readRuntimeEnv('RESEND_API_KEY') && readRuntimeEnv('EMAIL_FROM')) {
      const link = `${readRuntimeEnv('APP_URL') ?? ''}/login#${started.token}`
      await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${readRuntimeEnv('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: readRuntimeEnv('EMAIL_FROM'), to: email, subject: 'Your sign-in link', text: `Open this link to sign in. It expires in 15 minutes.\n\n${link}` }),
      }).catch(() => undefined)
    }
    return c.json(payload)
  })

  app.post('/api/auth/magic/consume', async (c) => {
    if (!csrfOk(c)) return c.json({ ok: false, error: 'forbidden' }, 403)
    const db = await getDb()
    const body = await c.req.json().catch(() => null) as { token?: string } | null
    const consumed = body?.token ? await consumeMagicLink(db, body.token, deviceId(c), new Date(), deviceLabel(c.req.header('user-agent'))) : null
    if (!consumed) return c.json({ ok: false, error: 'expired' }, 400)
    writeSessionCookie(c, consumed.session)
    return c.json(authPayload(consumed.session, { needsPin: true }))
  })

  app.post('/api/auth/dev', async (c) => {
    if (!demoSignInAllowed() || !csrfOk(c)) return c.json({ ok: false, error: 'forbidden' }, 403)
    const db = await getDb()
    const body = await c.req.json().catch(() => null) as { email?: string } | null
    const found = body?.email
      ? await userByEmail(db, body.email)
      : (await db.select().from(users).limit(1))[0] ?? null
    if (!found) return c.json({ ok: false, error: 'not_found' }, 404)
    const token = await openSession(db, found.id, deviceId(c), SESSION_TTL_MS, new Date(), deviceLabel(c.req.header('user-agent')))
    writeSessionCookie(c, token)
    return c.json(authPayload(token))
  })

  app.get('/api/session', async (c) => {
    const db = await getDb()
    const found = await currentUser(db, c)
    if (!found) return c.json({ authenticated: false })
    const tenant = (await db.select().from(tenants).where(eq(tenants.id, found.user.tenantId)))[0]
    return c.json({
      authenticated: true,
      locked: found.locked,
      hasPin: found.hasPin,
      user: { displayName: found.user.displayName, email: found.user.email },
      productName: tenant.productName,
      tagline: tenant.tagline,
      demo: isDemoBuild(),
    })
  })

  app.post('/api/auth/pin/setup', async (c) => {
    if (!csrfOk(c)) return c.json({ ok: false, error: 'forbidden' }, 403)
    const db = await getDb()
    const found = await currentUser(db, c)
    if (!found || found.locked) return c.json({ ok: false, error: 'unauthorized' }, 401)
    const device = deviceId(c)
    const body = await c.req.json().catch(() => null) as { pin?: string } | null
    if (!device) return c.json({ ok: false, error: 'device' }, 400)
    const saved = await savePin(db, found.user.id, device, body?.pin ?? '')
    if (!saved.ok) return c.json(saved, 400)
    return c.json({ ok: true })
  })

  app.post('/api/auth/pin/unlock', async (c) => {
    if (!csrfOk(c)) return c.json({ ok: false, error: 'forbidden' }, 403)
    const db = await getDb()
    const found = await currentUser(db, c)
    const token = readSessionToken(c)
    const device = deviceId(c)
    if (!found || !token || !device) return c.json({ ok: false, error: 'unauthorized' }, 401)
    const limited = await hitLimit(db, `pin:${found.user.id}:${device}`, 10, 15 * 60 * 1000)
    if (!limited.ok) return c.json({ ok: false, error: 'locked', retryAfter: limited.retryAfter }, 429)
    const body = await c.req.json().catch(() => null) as { pin?: string } | null
    const result = await unlockWithPin(db, found.user.id, device, body?.pin ?? '', token)
    return c.json(result, result.ok ? 200 : 401)
  })

  app.post('/api/auth/lock', async (c) => {
    if (!csrfOk(c)) return c.json({ ok: false, error: 'forbidden' }, 403)
    await lockSession(await getDb(), readSessionToken(c))
    return c.json({ ok: true })
  })

  app.post('/api/auth/logout', async (c) => {
    if (!csrfOk(c)) return c.json({ ok: false, error: 'forbidden' }, 403)
    await destroySession(await getDb(), readSessionToken(c))
    clearSessionCookie(c)
    return c.json({ ok: true })
  })

  app.post('/api/auth/logout-all', async (c) => {
    if (!csrfOk(c)) return c.json({ ok: false, error: 'forbidden' }, 403)
    const db = await getDb()
    const found = await currentUser(db, c)
    if (!found || found.locked) return c.json({ ok: false, error: 'unauthorized' }, 401)
    await destroyAllSessions(db, found.user.id)
    clearSessionCookie(c)
    return c.json({ ok: true })
  })

  app.get('/api/ui/devices', async (c) => {
    const db = await getDb()
    const found = await currentUser(db, c)
    if (!found) return c.json({ ok: false, error: 'unauthorized' }, 401)
    if (found.locked) return c.json({ ok: false, error: 'locked', hasPin: found.hasPin }, 423)
    return c.json({ devices: await listRememberedDevices(db, found.user.id, found.session.id) })
  })

  app.post('/api/ui/devices/:id/revoke', async (c) => {
    if (!csrfOk(c)) return c.json({ ok: false, error: 'forbidden' }, 403)
    const db = await getDb()
    const found = await currentUser(db, c)
    if (!found || found.locked) return c.json({ ok: false, error: 'unauthorized' }, 401)
    const revoked = await revokeRememberedDevice(db, found.user.id, c.req.param('id'))
    if (!revoked) return c.json({ ok: false, error: 'not_found' }, 404)
    const current = found.session.id === c.req.param('id')
    if (current) clearSessionCookie(c)
    return c.json({ ok: true, current })
  })

  app.post('/api/auth/passkey/register/options', async (c) => {
    if (!csrfOk(c)) return c.json({ ok: false, error: 'forbidden' }, 403)
    const db = await getDb()
    const found = await currentUser(db, c)
    if (!found || found.locked) return c.json({ ok: false, error: 'unauthorized' }, 401)
    const options = await registrationOptions(db, found.user.id, c.req.header('origin'), readRuntimeEnv('APP_URL'))
    if (!options) return c.json({ ok: false, error: 'origin' }, 400)
    return c.json(options)
  })

  app.post('/api/auth/passkey/register', async (c) => {
    if (!csrfOk(c)) return c.json({ ok: false, error: 'forbidden' }, 403)
    const db = await getDb()
    const found = await currentUser(db, c)
    if (!found || found.locked) return c.json({ ok: false, error: 'unauthorized' }, 401)
    const body = await c.req.json().catch(() => null) as RegistrationResponseJSON | null
    if (!body) return c.json({ ok: false, error: 'bad_body' }, 400)
    return c.json(await registerPasskey(db, found.user.id, body, c.req.header('origin'), readRuntimeEnv('APP_URL')))
  })

  app.post('/api/auth/passkey/login/options', async (c) => {
    if (!csrfOk(c)) return c.json({ ok: false, error: 'forbidden' }, 403)
    const db = await getDb()
    const body = await c.req.json().catch(() => null) as { email?: string } | null
    const options = body?.email ? await loginOptions(db, body.email, c.req.header('origin'), readRuntimeEnv('APP_URL')) : null
    if (!options) return c.json({ ok: false, error: 'unavailable' }, 400)
    return c.json(options)
  })

  app.post('/api/auth/passkey/login', async (c) => {
    if (!csrfOk(c)) return c.json({ ok: false, error: 'forbidden' }, 403)
    const db = await getDb()
    const body = await c.req.json().catch(() => null) as AuthenticationResponseJSON | null
    if (!body) return c.json({ ok: false, error: 'bad_body' }, 400)
    const logged = await loginPasskey(db, body, deviceId(c), c.req.header('origin'), readRuntimeEnv('APP_URL'), new Date(), deviceLabel(c.req.header('user-agent')))
    if (!logged) return c.json({ ok: false, error: 'verify' }, 401)
    writeSessionCookie(c, logged.session)
    return c.json(authPayload(logged.session))
  })

  app.post('/api/internal/tick', async (c) => {
    if (!tickAuthorized(c.req.header('x-talos-tick'))) return c.json({ ok: false, error: 'unauthorized' }, 401)
    const db = await getDb()
    const rows = await db.select().from(tenants)
    for (const tenant of rows) await runTick(db, await gatewayFor(db, tenant.id))
    return c.json({ ok: true, tenants: rows.length })
  })

  registerUiRoutes(app, getDb)
  registerBotRoutes(app, getDb)
  return app
}

function tickAuthorized(header: string | undefined): boolean {
  const expected = readRuntimeEnv('TICK_SECRET') ?? ''
  if (!expected || !header) return false
  const left = Buffer.from(sha256Hex(header))
  const right = Buffer.from(sha256Hex(expected))
  return timingSafeEqual(left, right)
}
