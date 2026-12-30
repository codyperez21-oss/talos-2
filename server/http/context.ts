import type { Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type { Db } from '../db.ts'
import { readRuntimeEnv } from '../runtime-env.ts'
import { SESSION_COOKIE_MAX_AGE, sessionFromToken } from '../domain/auth.ts'
import { createHttpGateway, DisconnectedGateway, MemoryGateway, type SmsGateway } from '../domain/gateway.ts'
import { getSecret } from '../domain/records.ts'
import { isDemoBuild, isProd } from '../lib.ts'

export const SESSION_COOKIE = 'talos_session'

function crossSite(): boolean {
  return readRuntimeEnv('CROSS_SITE_COOKIES') === '1'
}

export function readSessionToken(c: Context): string | undefined {
  const header = c.req.header('authorization')?.replace(/^Bearer\s+/i, '').trim() ?? ''
  if (header && !header.startsWith('talos_')) return header
  const cookie = getCookie(c, SESSION_COOKIE)
  if (cookie) return cookie
  return undefined
}

function exposeDemoSession(c: Context, token: string): void {
  // Browsers hide Set-Cookie on a Response built in page script. The demo
  // fetch adapter copies this header into its cookie jar.
  if (isDemoBuild()) c.header('x-talos-session', token)
}

export function writeSessionCookie(c: Context, token: string): void {
  if (crossSite()) {
    setCookie(c, SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'None',
      path: '/',
      secure: true,
      partitioned: true,
      maxAge: SESSION_COOKIE_MAX_AGE,
    })
  } else {
    const secure = (readRuntimeEnv('APP_URL') ?? '').startsWith('https://')
    setCookie(c, SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'Lax',
      path: '/',
      secure,
      maxAge: SESSION_COOKIE_MAX_AGE,
    })
  }
  exposeDemoSession(c, token)
}

export function clearSessionCookie(c: Context): void {
  if (crossSite()) deleteCookie(c, SESSION_COOKIE, { path: '/', secure: true, partitioned: true })
  else deleteCookie(c, SESSION_COOKIE, { path: '/' })
  exposeDemoSession(c, '')
}

export function authPayload(token: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { ok: true, token, ...extra }
}

export function deviceId(c: Context): string | null {
  const value = c.req.header('x-talos-device')?.trim() ?? ''
  return /^[A-Za-z0-9_-]{8,80}$/.test(value) ? value : null
}

export function csrfOk(c: Context): boolean {
  if (c.req.method === 'GET' || c.req.method === 'HEAD') return true
  return c.req.header('x-talos-request') === '1'
}

export async function currentUser(db: Db, c: Context) {
  return sessionFromToken(db, readSessionToken(c))
}

export async function gatewayFor(db: Db, tenantId: string): Promise<SmsGateway> {
  if (isDemoBuild()) return new MemoryGateway()
  const username = await getSecret(db, tenantId, 'sms_username')
  const password = await getSecret(db, tenantId, 'sms_password')
  if (!username || !password) return isProd() ? new DisconnectedGateway() : new MemoryGateway()
  const baseUrl = await getSecret(db, tenantId, 'sms_base_url')
  return createHttpGateway({ username, password, baseUrl: baseUrl ?? undefined })
}
