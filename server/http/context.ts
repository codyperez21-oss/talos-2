import type { Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type { Db } from '../db'
import { sessionFromToken } from '../domain/auth'
import { createHttpGateway, MemoryGateway, type SmsGateway } from '../domain/gateway'
import { getSecret } from '../domain/records'

export const SESSION_COOKIE = 'talos_session'

export function readSessionToken(c: Context): string | undefined {
  return getCookie(c, SESSION_COOKIE)
}

export function writeSessionCookie(c: Context, token: string): void {
  const secure = (process.env.APP_URL ?? '').startsWith('https://')
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    secure,
    maxAge: 30 * 24 * 60 * 60,
  })
}

export function clearSessionCookie(c: Context): void {
  deleteCookie(c, SESSION_COOKIE, { path: '/' })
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
  const username = await getSecret(db, tenantId, 'sms_username')
  const password = await getSecret(db, tenantId, 'sms_password')
  if (!username || !password) return new MemoryGateway()
  const baseUrl = await getSecret(db, tenantId, 'sms_base_url')
  return createHttpGateway({ username, password, baseUrl: baseUrl ?? undefined })
}
