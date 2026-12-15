import { and, eq, gt, isNull } from 'drizzle-orm'
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server'
import { isoBase64URL } from '@simplewebauthn/server/helpers'
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server'
import type { Db } from '../db'
import { hashPin, id, randomToken, sha256Hex, verifyPin } from '../lib'
import { authSessions, devicePins, magicLinks, rateLimits, users, webauthnChallenges, webauthnCredentials } from '../schema'
import { audit } from './records'

const PIN_RE = /^\d{4,6}$/

export async function hitLimit(db: Db, key: string, limit: number, windowMs: number, now = new Date()): Promise<{ ok: true } | { ok: false; retryAfter: number }> {
  const rows = await db.select().from(rateLimits).where(eq(rateLimits.key, key))
  const row = rows[0]
  if (!row || now.getTime() - row.windowStart.getTime() >= windowMs) {
    await db.insert(rateLimits).values({ key, windowStart: now, count: 1 }).onConflictDoUpdate({
      target: rateLimits.key,
      set: { windowStart: now, count: 1 },
    })
    return { ok: true }
  }
  if (row.count >= limit) return { ok: false, retryAfter: Math.ceil((windowMs - (now.getTime() - row.windowStart.getTime())) / 1000) }
  await db.update(rateLimits).set({ count: row.count + 1 }).where(eq(rateLimits.key, key))
  return { ok: true }
}

export async function userByEmail(db: Db, email: string) {
  const rows = await db.select().from(users).where(eq(users.email, email.trim().toLowerCase()))
  return rows[0] ?? null
}

export async function startMagicLink(db: Db, email: string, now = new Date()): Promise<{ token: string; userId: string } | null> {
  const user = await userByEmail(db, email)
  if (!user) return null
  const token = randomToken()
  await db.insert(magicLinks).values({
    id: id(), userId: user.id, tokenHash: sha256Hex(token), expiresAt: new Date(now.getTime() + 15 * 60 * 1000),
  })
  return { token, userId: user.id }
}

export async function consumeMagicLink(db: Db, token: string, deviceId: string | null, now = new Date()): Promise<{ session: string; userId: string } | null> {
  const rows = await db.select().from(magicLinks).where(and(eq(magicLinks.tokenHash, sha256Hex(token)), isNull(magicLinks.usedAt), gt(magicLinks.expiresAt, now)))
  const link = rows[0]
  if (!link) return null
  await db.update(magicLinks).set({ usedAt: now }).where(and(eq(magicLinks.id, link.id), isNull(magicLinks.usedAt)))
  const session = await openSession(db, link.userId, deviceId, 30 * 60 * 1000, now)
  const user = (await db.select().from(users).where(eq(users.id, link.userId)))[0]
  await audit(db, { tenantId: user.tenantId, actorType: 'user', actorId: user.id, action: 'auth.login', entityType: 'user', entityId: user.id, meta: { method: 'magic' } })
  return { session, userId: link.userId }
}

export async function openSession(db: Db, userId: string, deviceId: string | null, unlockedMs: number, now = new Date()): Promise<string> {
  const token = randomToken()
  await db.insert(authSessions).values({
    id: id(),
    userId,
    tokenHash: sha256Hex(token),
    deviceId,
    unlockedUntil: new Date(now.getTime() + unlockedMs),
    expiresAt: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
  })
  return token
}

export async function sessionFromToken(db: Db, token: string | undefined, now = new Date()) {
  if (!token) return null
  const rows = await db.select().from(authSessions).where(eq(authSessions.tokenHash, sha256Hex(token)))
  const session = rows[0]
  if (!session || session.expiresAt.getTime() <= now.getTime()) return null
  const user = (await db.select().from(users).where(eq(users.id, session.userId)))[0]
  if (!user) return null
  const pin = session.deviceId
    ? (await db.select().from(devicePins).where(and(eq(devicePins.userId, user.id), eq(devicePins.deviceId, session.deviceId))))[0]
    : undefined
  return { session, user, hasPin: Boolean(pin), locked: !session.unlockedUntil || session.unlockedUntil.getTime() <= now.getTime() }
}

export async function destroySession(db: Db, token: string | undefined): Promise<void> {
  if (!token) return
  await db.delete(authSessions).where(eq(authSessions.tokenHash, sha256Hex(token)))
}

export async function lockSession(db: Db, token: string | undefined): Promise<void> {
  if (!token) return
  await db.update(authSessions).set({ unlockedUntil: new Date(0) }).where(eq(authSessions.tokenHash, sha256Hex(token)))
}

export async function savePin(db: Db, userId: string, deviceId: string, pin: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!PIN_RE.test(pin) || !deviceId) return { ok: false, error: 'bad_pin' }
  const pinHash = hashPin(pin)
  const existing = (await db.select().from(devicePins).where(and(eq(devicePins.userId, userId), eq(devicePins.deviceId, deviceId))))[0]
  if (existing) await db.update(devicePins).set({ pinHash, fails: 0, lockedUntil: null }).where(eq(devicePins.id, existing.id))
  else await db.insert(devicePins).values({ id: id(), userId, deviceId, pinHash })
  return { ok: true }
}

export async function unlockWithPin(db: Db, userId: string, deviceId: string, pin: string, token: string, now = new Date()): Promise<{ ok: true } | { ok: false; error: string; retryAfter?: number }> {
  const row = (await db.select().from(devicePins).where(and(eq(devicePins.userId, userId), eq(devicePins.deviceId, deviceId))))[0]
  if (!row) return { ok: false, error: 'no_pin' }
  if (row.lockedUntil && row.lockedUntil.getTime() > now.getTime()) {
    return { ok: false, error: 'locked', retryAfter: Math.ceil((row.lockedUntil.getTime() - now.getTime()) / 1000) }
  }
  if (!verifyPin(pin, row.pinHash)) {
    const fails = row.fails + 1
    const lockedUntil = fails >= 5 ? new Date(now.getTime() + 15 * 60 * 1000) : null
    await db.update(devicePins).set({ fails, lockedUntil }).where(eq(devicePins.id, row.id))
    const user = (await db.select().from(users).where(eq(users.id, userId)))[0]
    if (user) await audit(db, { tenantId: user.tenantId, actorType: 'user', actorId: userId, action: 'auth.pin_fail', entityType: 'user', entityId: userId, meta: { fails } })
    return { ok: false, error: 'bad_pin', retryAfter: lockedUntil ? 15 * 60 : undefined }
  }
  await db.update(devicePins).set({ fails: 0, lockedUntil: null }).where(eq(devicePins.id, row.id))
  await db.update(authSessions).set({ unlockedUntil: new Date(now.getTime() + 12 * 60 * 60 * 1000), deviceId }).where(eq(authSessions.tokenHash, sha256Hex(token)))
  return { ok: true }
}

function originOf(origin: string | undefined, appUrl: string | undefined): { origin: string; rpID: string } | null {
  const raw = origin || appUrl
  if (!raw) return null
  try {
    const url = new URL(raw)
    if (appUrl && process.env.NODE_ENV === 'production' && url.origin !== new URL(appUrl).origin) return null
    return { origin: url.origin, rpID: url.hostname }
  } catch {
    return null
  }
}

export async function registrationOptions(db: Db, userId: string, originHeader: string | undefined, appUrl: string | undefined) {
  const place = originOf(originHeader, appUrl)
  const user = (await db.select().from(users).where(eq(users.id, userId)))[0]
  if (!place || !user) return null
  const existing = await db.select().from(webauthnCredentials).where(eq(webauthnCredentials.userId, userId))
  const options = await generateRegistrationOptions({
    rpName: 'Talos',
    rpID: place.rpID,
    userName: user.email,
    userID: new TextEncoder().encode(user.id),
    userDisplayName: user.displayName,
    attestationType: 'none',
    excludeCredentials: existing.map((row) => ({ id: row.id })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
  })
  await db.insert(webauthnChallenges).values({ id: id(), userId, kind: 'register', challenge: options.challenge, expiresAt: new Date(Date.now() + 5 * 60 * 1000) })
  return options
}

export async function registerPasskey(db: Db, userId: string, response: RegistrationResponseJSON, originHeader: string | undefined, appUrl: string | undefined) {
  const place = originOf(originHeader, appUrl)
  if (!place) return { ok: false as const, error: 'origin' }
  const challenges = await db.select().from(webauthnChallenges).where(and(eq(webauthnChallenges.userId, userId), eq(webauthnChallenges.kind, 'register')))
  const challenge = challenges.sort((a, b) => b.expiresAt.getTime() - a.expiresAt.getTime())[0]
  if (!challenge || challenge.expiresAt.getTime() < Date.now()) return { ok: false as const, error: 'challenge' }
  const verified = await verifyRegistrationResponse({ response, expectedChallenge: challenge.challenge, expectedOrigin: place.origin, expectedRPID: place.rpID })
  if (!verified.verified) return { ok: false as const, error: 'verify' }
  const credential = verified.registrationInfo.credential
  await db.insert(webauthnCredentials).values({
    id: credential.id,
    userId,
    publicKey: isoBase64URL.fromBuffer(credential.publicKey),
    counter: credential.counter,
    transports: response.response.transports?.join(',') ?? null,
  }).onConflictDoNothing()
  await db.delete(webauthnChallenges).where(eq(webauthnChallenges.id, challenge.id))
  return { ok: true as const }
}

export async function loginOptions(db: Db, email: string, originHeader: string | undefined, appUrl: string | undefined) {
  const place = originOf(originHeader, appUrl)
  const user = await userByEmail(db, email)
  if (!place || !user) return null
  const creds = await db.select().from(webauthnCredentials).where(eq(webauthnCredentials.userId, user.id))
  const options = await generateAuthenticationOptions({
    rpID: place.rpID,
    allowCredentials: creds.map((row) => ({ id: row.id })),
    userVerification: 'preferred',
  })
  await db.insert(webauthnChallenges).values({ id: id(), userId: user.id, email: user.email, kind: 'login', challenge: options.challenge, expiresAt: new Date(Date.now() + 5 * 60 * 1000) })
  return options
}

export async function loginPasskey(db: Db, response: AuthenticationResponseJSON, deviceId: string | null, originHeader: string | undefined, appUrl: string | undefined, now = new Date()) {
  const place = originOf(originHeader, appUrl)
  if (!place) return null
  const stored = (await db.select().from(webauthnCredentials).where(eq(webauthnCredentials.id, response.id)))[0]
  if (!stored) return null
  const challenges = await db.select().from(webauthnChallenges).where(and(eq(webauthnChallenges.userId, stored.userId), eq(webauthnChallenges.kind, 'login')))
  const challenge = challenges.sort((a, b) => b.expiresAt.getTime() - a.expiresAt.getTime())[0]
  if (!challenge) return null
  const verified = await verifyAuthenticationResponse({
    response,
    expectedChallenge: challenge.challenge,
    expectedOrigin: place.origin,
    expectedRPID: place.rpID,
    credential: { id: stored.id, publicKey: isoBase64URL.toBuffer(stored.publicKey), counter: stored.counter },
  })
  if (!verified.verified) return null
  await db.update(webauthnCredentials).set({ counter: verified.authenticationInfo.newCounter }).where(eq(webauthnCredentials.id, stored.id))
  await db.delete(webauthnChallenges).where(eq(webauthnChallenges.id, challenge.id))
  const session = await openSession(db, stored.userId, deviceId, 12 * 60 * 60 * 1000, now)
  const user = (await db.select().from(users).where(eq(users.id, stored.userId)))[0]
  await audit(db, { tenantId: user.tenantId, actorType: 'user', actorId: user.id, action: 'auth.login', entityType: 'user', entityId: user.id, meta: { method: 'passkey' } })
  return { session, userId: stored.userId }
}
