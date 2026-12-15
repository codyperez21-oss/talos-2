import '../polyfill'
import { Buffer } from 'buffer'
import browserify from 'crypto-browserify'
import { scrypt } from '@noble/hashes/scrypt.js'

export function randomBytes(size: number): Buffer {
  return Buffer.from(browserify.randomBytes(size))
}

export function scryptSync(password: string | Uint8Array, salt: string | Uint8Array, keylen: number, options?: { N?: number; r?: number; p?: number }): Buffer {
  const out = scrypt(password, salt, { N: options?.N ?? 16384, r: options?.r ?? 8, p: options?.p ?? 1, dkLen: keylen })
  return Buffer.from(out)
}

export function timingSafeEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) throw new Error('timingSafeEqual length')
  let diff = 0
  for (let i = 0; i < left.length; i += 1) diff |= left[i] ^ right[i]
  return diff === 0
}

export const createHash = browserify.createHash
export const createHmac = browserify.createHmac
export const createCipheriv = browserify.createCipheriv
export const createDecipheriv = browserify.createDecipheriv
export const pbkdf2Sync = browserify.pbkdf2Sync
