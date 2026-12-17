import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { DateTime } from 'luxon'
import { readRuntimeEnv } from './runtime-env.ts'

export const id = () => randomBytes(16).toString('hex')

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

export function hmacHex(secret: string, value: string): string {
  return createHmac('sha256', secret).update(value, 'utf8').digest('hex')
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url')
}

export function isProd(): boolean {
  return readRuntimeEnv('NODE_ENV') === 'production'
}

export function isDemoBuild(): boolean {
  return readRuntimeEnv('DEMO_BUILD') === '1'
}

export function demoSignInAllowed(): boolean {
  return devLoginAllowed() || isDemoBuild()
}

export function devLoginAllowed(): boolean {
  return readRuntimeEnv('DEV_LOGIN') === '1' && !isProd()
}

export function exposeLinksAllowed(): boolean {
  return readRuntimeEnv('DEV_EXPOSE_LINKS') === '1' && !isProd()
}

export function demoAutoreply(): boolean {
  return readRuntimeEnv('DEMO_AUTOREPLY') === '1' && !isProd()
}

function encryptionKey(): Buffer | null {
  const raw = readRuntimeEnv('TOKEN_ENCRYPTION_KEY')
  if (!raw) return null
  const buf = Buffer.from(raw, 'base64')
  if (buf.length !== 32) throw new Error('TOKEN_ENCRYPTION_KEY must decode to 32 bytes')
  return buf
}

export function encryptSecret(plain: string): string {
  const key = encryptionKey()
  if (!key) {
    if (isProd()) throw new Error('TOKEN_ENCRYPTION_KEY is required')
    return `devplain:${Buffer.from(plain, 'utf8').toString('base64url')}`
  }
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${enc.toString('base64url')}`
}

export function decryptSecret(stored: string): string {
  if (stored.startsWith('devplain:')) {
    if (isProd()) throw new Error('refusing a development secret in production')
    return Buffer.from(stored.slice('devplain:'.length), 'base64url').toString('utf8')
  }
  const [version, iv, tag, data] = stored.split(':')
  if (version !== 'v1' || !iv || !tag || !data) throw new Error('bad secret')
  const key = encryptionKey()
  if (!key) throw new Error('TOKEN_ENCRYPTION_KEY is required')
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'))
  decipher.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8')
}

export function hashPin(pin: string): string {
  const salt = randomBytes(16)
  const hash = scryptSync(pin, salt, 32, { N: 16384, r: 8, p: 1 })
  return `scrypt:${salt.toString('base64url')}:${hash.toString('base64url')}`
}

export function verifyPin(pin: string, stored: string): boolean {
  const [kind, salt, hash] = stored.split(':')
  if (kind !== 'scrypt' || !salt || !hash) return false
  const next = scryptSync(pin, Buffer.from(salt, 'base64url'), 32, { N: 16384, r: 8, p: 1 })
  const current = Buffer.from(hash, 'base64url')
  if (current.length !== next.length) return false
  return timingSafeEqual(current, next)
}

export function mintApiKey(): { token: string; prefix: string; hash: string } {
  const prefix = randomBytes(4).toString('hex')
  const secret = randomBytes(24).toString('base64url')
  const token = `talos_${prefix}_${secret}`
  return { token, prefix, hash: sha256Hex(token) }
}

const REDACT = /phone|email|text|body|token|password|secret|authorization|pin|reply|note|draft|address/i

export function logInfo(event: string, fields: Record<string, unknown> = {}): void {
  const safe: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(fields)) {
    if (REDACT.test(key)) continue
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value == null) safe[key] = value
  }
  console.log(JSON.stringify({ level: 'info', event, ...safe }))
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return null
}

export const DRAFT_ID = /^[A-Za-z0-9_.:-]{1,60}$/
export const REQUEST_ID = /^[A-Za-z0-9_.:-]{1,80}$/

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i

export function containsEmail(text: string): boolean {
  return EMAIL.test(text)
}

export function containsPhone(text: string): boolean {
  const plus = text.match(/\+\d[\d\s().-]{8,20}/g) ?? []
  for (const match of plus) {
    const digits = match.replace(/\D/g, '')
    if (digits.length >= 10 && digits.length <= 15) return true
  }
  if (/(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/.test(text)) return true
  const runs = text.match(/\d{10,}/g) ?? []
  for (const run of runs) {
    if (run.length === 10) return true
    if (run.length === 11 && run.startsWith('1')) return true
  }
  return false
}

export function containsContact(text: string): boolean {
  return containsEmail(text) || containsPhone(text)
}

export function containsFullName(text: string, name: string): boolean {
  const parts = name.trim().split(/\s+/).filter((part) => part.length > 1)
  if (parts.length < 2) return false
  return text.toLowerCase().includes(parts.join(' ').toLowerCase())
}

export function hasExplicitOffset(value: string): boolean {
  return /(?:Z|[+-]\d{2}:\d{2})$/.test(value.trim())
}

export function toE164(input: string | null | undefined): string | null {
  if (!input) return null
  const trimmed = input.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('+')) {
    const digits = trimmed.slice(1).replace(/\D/g, '')
    if (digits.length >= 10 && digits.length <= 15) return `+${digits}`
    return null
  }
  const digits = trimmed.replace(/\D/g, '')
  if (digits.length === 10) return `+1${digits}`
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`
  return null
}

export type QuietWindow = { open: boolean; sendAfter: Date | null }

export function evaluateQuietHours(now: Date, timeZone: string, startHour: number, endHour: number): QuietWindow {
  const local = DateTime.fromJSDate(now, { zone: timeZone })
  const minute = local.hour * 60 + local.minute
  const start = startHour * 60
  const end = endHour * 60
  if (minute >= start && minute < end) return { open: true, sendAfter: null }
  let next = local.set({ hour: startHour, minute: 0, second: 0, millisecond: 0 })
  if (minute >= end) next = next.plus({ days: 1 })
  return { open: false, sendAfter: next.toUTC().toJSDate() }
}

export function civilDate(now: Date, timeZone: string): string {
  return DateTime.fromJSDate(now, { zone: timeZone }).toISODate() ?? ''
}

export function greetingFor(now: Date, timeZone: string): string {
  const hour = DateTime.fromJSDate(now, { zone: timeZone }).hour
  if (hour < 12) return 'Good morning'
  if (hour < 17) return 'Good afternoon'
  return 'Good evening'
}

export function addMs(now: Date, ms: number): Date {
  return new Date(now.getTime() + ms)
}

export function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null
}
