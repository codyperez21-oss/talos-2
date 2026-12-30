import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scryptSync } from 'node:crypto'
import { DateTime } from 'luxon'
import { readRuntimeEnv } from './runtime-env.ts'

export const id = () => bytesToHex(asBytes(randomBytes(16)))

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

export function hmacHex(secret: string, value: string): string {
  return createHmac('sha256', secret).update(value, 'utf8').digest('hex')
}

export function randomToken(bytes = 32): string {
  return bytesToBase64Url(asBytes(randomBytes(bytes)))
}

function asBytes(value: Uint8Array | ArrayBuffer | string): Uint8Array {
  if (typeof value === 'string') return new TextEncoder().encode(value)
  if (value instanceof Uint8Array) return value
  return new Uint8Array(value)
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length === 0 || hex.length % 2 !== 0 || /[^0-9a-f]/i.test(hex)) return null
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i += 1) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

export function bytesToBase64(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0
    const triple = (a << 16) | (b << 8) | c
    out += BASE64[(triple >> 18) & 63] + BASE64[(triple >> 12) & 63]
    out += i + 1 < bytes.length ? BASE64[(triple >> 6) & 63] : '='
    out += i + 2 < bytes.length ? BASE64[triple & 63] : '='
  }
  return out
}

export function base64ToBytes(value: string): Uint8Array {
  const clean = value.replaceAll(/[^A-Za-z0-9+/]/g, '')
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4))
  let offset = 0
  for (let i = 0; i < clean.length; i += 4) {
    const a = BASE64.indexOf(clean[i] ?? 'A')
    const b = BASE64.indexOf(clean[i + 1] ?? 'A')
    const c = clean[i + 2] ? BASE64.indexOf(clean[i + 2]) : 0
    const d = clean[i + 3] ? BASE64.indexOf(clean[i + 3]) : 0
    const triple = (a << 18) | (b << 12) | (c << 6) | d
    if (offset < out.length) out[offset++] = (triple >> 16) & 255
    if (clean[i + 2] && offset < out.length) out[offset++] = (triple >> 8) & 255
    if (clean[i + 3] && offset < out.length) out[offset++] = triple & 255
  }
  return out.subarray(0, offset)
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

export function base64UrlToBytes(value: string): Uint8Array {
  const padded = value.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - (value.length % 4)) % 4)
  return base64ToBytes(padded)
}

export function utf8Bytes(value: string): Uint8Array {
  return new TextEncoder().encode(value)
}

export function timingSafeEqualBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length === 0 || left.length !== right.length) return false
  let diff = 0
  for (let i = 0; i < left.length; i += 1) diff |= left[i] ^ right[i]
  return diff === 0
}

export function secretsMatch(left: string, right: string): boolean {
  return timingSafeEqualBytes(utf8Bytes(sha256Hex(left)), utf8Bytes(sha256Hex(right)))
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

function encryptionKey(): Uint8Array | null {
  const raw = readRuntimeEnv('TOKEN_ENCRYPTION_KEY')
  if (!raw) return null
  const buf = base64ToBytes(raw)
  if (buf.length !== 32) throw new Error('TOKEN_ENCRYPTION_KEY must decode to 32 bytes')
  return buf
}

export function encryptSecret(plain: string): string {
  const key = encryptionKey()
  if (!key) {
    if (isProd()) throw new Error('TOKEN_ENCRYPTION_KEY is required')
    return `devplain:${bytesToBase64Url(utf8Bytes(plain))}`
  }
  const iv = asBytes(randomBytes(12))
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const enc = concatBytes(asBytes(cipher.update(plain, 'utf8')), asBytes(cipher.final()))
  const tag = asBytes(cipher.getAuthTag())
  return `v1:${bytesToBase64Url(iv)}:${bytesToBase64Url(tag)}:${bytesToBase64Url(enc)}`
}

export function decryptSecret(stored: string): string {
  if (stored.startsWith('devplain:')) {
    if (isProd()) throw new Error('refusing a development secret in production')
    return new TextDecoder().decode(base64UrlToBytes(stored.slice('devplain:'.length)))
  }
  const [version, iv, tag, data] = stored.split(':')
  if (version !== 'v1' || !iv || !tag || !data) throw new Error('bad secret')
  const key = encryptionKey()
  if (!key) throw new Error('TOKEN_ENCRYPTION_KEY is required')
  const decipher = createDecipheriv('aes-256-gcm', key, base64UrlToBytes(iv))
  decipher.setAuthTag(base64UrlToBytes(tag))
  const plain = concatBytes(asBytes(decipher.update(base64UrlToBytes(data))), asBytes(decipher.final()))
  return new TextDecoder().decode(plain)
}

function concatBytes(left: Uint8Array, right: Uint8Array): Uint8Array {
  const out = new Uint8Array(left.length + right.length)
  out.set(left, 0)
  out.set(right, left.length)
  return out
}

export function hashPin(pin: string): string {
  const salt = asBytes(randomBytes(16))
  const hash = asBytes(scryptSync(pin, salt, 32, { N: 16384, r: 8, p: 1 }))
  return `scrypt:${bytesToBase64Url(salt)}:${bytesToBase64Url(hash)}`
}

export function verifyPin(pin: string, stored: string): boolean {
  const [kind, salt, hash] = stored.split(':')
  if (kind !== 'scrypt' || !salt || !hash) return false
  const next = asBytes(scryptSync(pin, base64UrlToBytes(salt), 32, { N: 16384, r: 8, p: 1 }))
  const current = base64UrlToBytes(hash)
  return timingSafeEqualBytes(current, next)
}

export function mintApiKey(): { token: string; prefix: string; hash: string } {
  const prefix = bytesToHex(asBytes(randomBytes(4)))
  const secret = bytesToBase64Url(asBytes(randomBytes(24)))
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
