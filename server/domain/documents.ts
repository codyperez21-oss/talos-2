import { and, desc, eq } from 'drizzle-orm'
import type { Db } from '../db.ts'
import { id, isDemoBuild } from '../lib.ts'
import { readRuntimeEnv } from '../runtime-env.ts'
import { businesses, clients, documents } from '../schema.ts'

export const DOCUMENT_BUCKETS = ['client-evaluations', 'philosophy', 'nido'] as const
export type DocumentBucket = (typeof DOCUMENT_BUCKETS)[number]

const MAX_BYTES = 8 * 1024 * 1024

const ALLOWED_EXT = new Set(['pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'txt', 'doc', 'docx'])

export function decodeDocument(value: string): Uint8Array | null {
  const clean = value.replace(/^data:[^,]*,/, '').replace(/\s/g, '')
  if (!clean || clean.length > 12_000_000) return null
  try {
    const binary = atob(clean)
    if (binary.length > MAX_BYTES) return null
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
    return bytes
  } catch {
    return null
  }
}

export function encodeDocument(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function extensionOf(name: string): string {
  const match = /\.([A-Za-z0-9]+)$/.exec(name.trim())
  return match?.[1]?.toLowerCase() ?? ''
}

export function documentMime(fileName: string, mime: string): string | null {
  const clean = mime.trim().toLowerCase()
  const extension = extensionOf(fileName)
  const allowed = clean === 'application/pdf'
    || clean.startsWith('image/')
    || clean === 'text/plain'
    || clean === 'application/msword'
    || clean === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    || ((clean === '' || clean === 'application/octet-stream') && ALLOWED_EXT.has(extension))
  if (!allowed) return null
  if (clean && clean !== 'application/octet-stream') return clean
  if (extension === 'pdf') return 'application/pdf'
  if (extension === 'png') return 'image/png'
  if (extension === 'jpg' || extension === 'jpeg') return 'image/jpeg'
  if (extension === 'webp') return 'image/webp'
  if (extension === 'gif') return 'image/gif'
  if (extension === 'txt') return 'text/plain'
  return 'application/octet-stream'
}

function safeName(name: string): string {
  const trimmed = name.trim().slice(0, 180) || 'document'
  return trimmed.replace(/[^A-Za-z0-9._-]+/g, '-')
}

function storageAuth(): { base: string; key: string } | null {
  if (isDemoBuild()) return null
  const base = readRuntimeEnv('SUPABASE_URL')?.replace(/\/$/, '')
  const key = readRuntimeEnv('SUPABASE_SERVICE_ROLE_KEY') || readRuntimeEnv('SUPABASE_SECRET_KEY')
  if (!base || !key) return null
  return { base, key }
}

function objectUrl(auth: { base: string }, bucket: string, path: string): string {
  return `${auth.base}/storage/v1/object/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`
}

async function putObject(bucket: string, path: string, bytes: Uint8Array, mime: string): Promise<boolean> {
  const auth = storageAuth()
  if (!auth) return false
  const response = await fetch(objectUrl(auth, bucket, path), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${auth.key}`,
      apikey: auth.key,
      'Content-Type': mime || 'application/octet-stream',
      'x-upsert': 'true',
    },
    body: new Blob([bytes.slice()]),
  })
  return response.ok
}

async function removeObject(bucket: string | null, path: string | null): Promise<void> {
  const auth = storageAuth()
  if (!auth || !bucket || !path) return
  await fetch(objectUrl(auth, bucket, path), {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${auth.key}`, apikey: auth.key },
  })
}

export async function signedDocumentUrl(bucket: string | null, path: string | null): Promise<string | null> {
  const auth = storageAuth()
  if (!auth || !bucket || !path) return null
  const response = await fetch(`${auth.base}/storage/v1/object/sign/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${auth.key}`, apikey: auth.key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ expiresIn: 3600 }),
  })
  if (!response.ok) return null
  const body = await response.json() as { signedURL?: string; signedUrl?: string }
  const signed = body.signedURL ?? body.signedUrl
  if (!signed) return null
  return signed.startsWith('http') ? signed : `${auth.base}/storage/v1${signed}`
}

export function documentMeta(row: typeof documents.$inferSelect) {
  return {
    id: row.id,
    bucket: row.bucket,
    ownerType: row.ownerType,
    ownerId: row.ownerId,
    category: row.category,
    fileName: row.fileName,
    mime: row.mime,
    byteSize: row.byteSize,
    createdAt: row.createdAt.toISOString(),
  }
}

async function ownerFor(db: Db, tenantId: string, bucket: DocumentBucket, ownerId: string | null, category: string | null) {
  if (bucket === 'client-evaluations') {
    if (!ownerId) return null
    const client = (await db.select().from(clients).where(and(eq(clients.id, ownerId), eq(clients.tenantId, tenantId))))[0]
    if (!client) return null
    return { businessId: client.businessId, ownerType: 'client', ownerId: client.id, category: category || 'evaluation' }
  }
  const kind = bucket === 'nido' ? 'venture' : 'practice'
  const rows = await db.select().from(businesses).where(and(eq(businesses.tenantId, tenantId), eq(businesses.kind, kind)))
  const business = ownerId ? rows.find((row) => row.id === ownerId) ?? null : rows[0] ?? null
  if (!business) return null
  const nextCategory = bucket === 'philosophy'
    ? (category === 'recovery' ? 'recovery' : 'training')
    : (category || 'document')
  return { businessId: business.id, ownerType: 'business', ownerId: business.id, category: nextCategory }
}

export async function listDocuments(db: Db, tenantId: string, bucket: DocumentBucket, ownerId: string | null, category: string | null) {
  const owner = await ownerFor(db, tenantId, bucket, ownerId, category)
  if (!owner && ownerId) return []
  const filters = [eq(documents.tenantId, tenantId), eq(documents.bucket, bucket)]
  if (ownerId && owner) filters.push(eq(documents.ownerId, owner.ownerId))
  if (category) filters.push(eq(documents.category, owner?.category ?? category))
  const rows = await db.select().from(documents).where(and(...filters)).orderBy(desc(documents.createdAt))
  return rows.map(documentMeta)
}

export async function saveDocument(db: Db, tenantId: string, input: {
  bucket: DocumentBucket
  ownerId: string | null
  category: string | null
  fileName: string
  mime: string
  contentBase64: string
}) {
  const mime = documentMime(input.fileName, input.mime)
  const bytes = decodeDocument(input.contentBase64)
  if (!mime || !bytes || !bytes.length) return { error: 'bad_file' as const }
  const owner = await ownerFor(db, tenantId, input.bucket, input.ownerId, input.category)
  if (!owner) return { error: 'bad_owner' as const }
  const documentId = id()
  const path = `${tenantId}/${owner.ownerId}/${documentId}-${safeName(input.fileName)}`
  await putObject(input.bucket, path, bytes, mime)
  await db.insert(documents).values({
    id: documentId,
    tenantId,
    businessId: owner.businessId,
    ownerType: owner.ownerType,
    ownerId: owner.ownerId,
    category: owner.category,
    fileName: input.fileName.trim().slice(0, 180),
    mime,
    contentBase64: encodeDocument(bytes),
    bucket: input.bucket,
    storagePath: path,
    byteSize: bytes.length,
  })
  return { ok: true as const, id: documentId }
}

export async function openDocument(db: Db, tenantId: string, documentId: string) {
  const row = (await db.select().from(documents).where(and(eq(documents.id, documentId), eq(documents.tenantId, tenantId))))[0]
  if (!row) return null
  const url = await signedDocumentUrl(row.bucket, row.storagePath)
  return {
    fileName: row.fileName,
    mime: row.mime,
    url,
    contentBase64: url ? null : row.contentBase64,
  }
}

export async function removeDocument(db: Db, tenantId: string, documentId: string) {
  const row = (await db.select().from(documents).where(and(eq(documents.id, documentId), eq(documents.tenantId, tenantId))))[0]
  if (!row) return false
  await removeObject(row.bucket, row.storagePath)
  await db.delete(documents).where(eq(documents.id, row.id))
  return true
}
