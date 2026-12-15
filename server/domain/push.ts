import webpush from 'web-push'
import { eq } from 'drizzle-orm'
import type { Db } from '../db'
import { isDemoBuild, logInfo } from '../lib'
import { pushSubscriptions } from '../schema'
import type { PushNote } from './ingest-types'

export async function dispatchPushes(db: Db, notes: PushNote[]): Promise<void> {
  const publicKey = process.env.VAPID_PUBLIC_KEY
  const privateKey = process.env.VAPID_PRIVATE_KEY
  if (!publicKey || !privateKey || notes.length === 0 || isDemoBuild()) return
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:talos@localhost', publicKey, privateKey)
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
