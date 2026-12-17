import webpush from 'web-push'
import { eq } from 'drizzle-orm'
import type { Db } from '../db.ts'
import { readRuntimeEnv } from '../runtime-env.ts'
import { isDemoBuild, logInfo } from '../lib.ts'
import { pushSubscriptions } from '../schema.ts'
import type { PushNote } from './ingest-types.ts'

export async function dispatchPushes(db: Db, notes: PushNote[]): Promise<void> {
  const publicKey = readRuntimeEnv('VAPID_PUBLIC_KEY')
  const privateKey = readRuntimeEnv('VAPID_PRIVATE_KEY')
  if (!publicKey || !privateKey || notes.length === 0 || isDemoBuild()) return
  webpush.setVapidDetails(readRuntimeEnv('VAPID_SUBJECT') || 'mailto:talos@localhost', publicKey, privateKey)
  for (const note of notes) {
    const subs = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.tenantId, note.tenantId))
    for (const sub of subs) {
      try {
        await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify({
          title: note.title, body: note.body, tag: note.tag, url: note.url,
        }))
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode
        if (status === 404 || status === 410) await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, sub.id))
        else logInfo('push.failed', { status: status ?? 0 })
      }
    }
  }
}
