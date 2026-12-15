import { Buffer } from 'buffer'
import process from 'process'

// The browser Buffer build does not know Node's base64url encoding.
// Tokens, hashes, and encrypted secrets all use it.
const from = Buffer.from as unknown as (value: unknown, encoding?: unknown, length?: unknown) => Buffer
const toString = Buffer.prototype.toString
const isEncoding = Buffer.isEncoding.bind(Buffer)

function standardBase64(value: string) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4))
  return normalized + pad
}

Buffer.isEncoding = ((encoding: string) => encoding === 'base64url' || isEncoding(encoding)) as typeof Buffer.isEncoding

Buffer.from = ((value: unknown, encodingOrOffset?: unknown, length?: unknown) => {
  if (encodingOrOffset === 'base64url' && typeof value === 'string') return from(standardBase64(value), 'base64')
  return from(value, encodingOrOffset, length)
}) as typeof Buffer.from

Buffer.prototype.toString = function (this: Buffer, encoding?: string, start?: number, end?: number) {
  if (encoding === 'base64url') {
    return toString.call(this, 'base64', start, end).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
  }
  return toString.call(this, encoding, start, end)
}

const root = globalThis as typeof globalThis & {
  Buffer: typeof Buffer
  process: typeof process
  global: typeof globalThis
}

root.Buffer = Buffer
root.process = process
root.global = root
