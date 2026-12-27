import { readFileSync } from 'node:fs'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createApp } from '../server/http/app'
import { businesses, packages, payments, practiceSessions, textDrafts, watchBriefs, watchItems } from '../server/schema'
import { id } from '../server/lib'
import { DateTime } from 'luxon'
import { makeWorld } from './helpers'

const paidOn = DateTime.now().setZone('America/New_York').toISODate() ?? '2026-12-26'

async function login(app: ReturnType<typeof createApp>) {
  process.env.DEV_LOGIN = '1'
  const headers = { 'content-type': 'application/json', 'x-talos-request': '1', 'x-talos-device': 'stage4device' }
  const response = await app.request('/api/auth/dev', { method: 'POST', headers, body: JSON.stringify({ email: 'ada@example.com' }) })
  const cookie = (response.headers.get('set-cookie') ?? '').split(';')[0]
  return { cookie, headers: { ...headers, cookie } }
}

describe('stage 4 today and watches', () => {
  it('ships one today watches migration for the app and for Supabase', () => {
    const app = readFileSync('server/migrations/0006_today_watches.sql', 'utf8')
    const remote = readFileSync('supabase/migrations/20261226230008_today_watches.sql', 'utf8')
    expect(app).toBe(remote)
    expect(app).toContain('desk_states')
    expect(app).not.toContain('trading_snapshots')
  })

  it('confirms a session, hides a dismissed focus item, and queues a renewal draft', async () => {
    const world = await makeWorld()
    try {
      const sessionId = id()
      const packageId = id()
      await world.db.insert(practiceSessions).values({
        id: sessionId, tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId,
        startsAt: new Date(Date.now() + 3 * 3600000), sessionType: 'recovery', status: 'scheduled', travelFeeCents: 2500,
      })
      await world.db.insert(packages).values({
        id: packageId, tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId,
        sessionType: 'recovery', sessionsPurchased: 4, sessionsUsed: 3, priceCents: 80000, travelFeeCents: 1500,
        purchasedOn: '2026-12-01', renewalStatus: 'active',
      })
      await world.db.insert(payments).values({
        id: id(), tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId,
        label: 'Package', amountCents: 80000, paidCents: 80000, paidOn,
      })
      await world.db.insert(payments).values({
        id: id(), tenantId: world.tenantId, businessId: world.outreachId, clientId: world.clientId,
        label: 'Should stay out of RVLTN', amountCents: 9900, paidCents: 9900, paidOn,
      })
      const app = createApp(async () => world.db)
      const session = await login(app)
      const desk = await (await app.request('/api/ui/today/desk', { headers: session.headers })).json() as {
        confirmations: { id: string }[]
        focus: { key: string }[]
        revenue: { paidCents: number; practiceName: string }
        travel: { totalCents: number }
        renewals: { packageId: string }[]
        replete: { name: string } | null
      }
      expect(desk.confirmations.some((row) => row.id === sessionId)).toBe(true)
      expect(desk.revenue.paidCents).toBe(80000)
      expect(desk.travel.totalCents).toBe(4000)
      expect(desk.renewals.some((row) => row.packageId === packageId)).toBe(true)
      const confirmed = await app.request(`/api/ui/sessions/${sessionId}`, { method: 'PATCH', headers: session.headers, body: JSON.stringify({ status: 'confirmed' }) })
      expect(confirmed.status).toBe(200)
      const afterConfirm = await (await app.request('/api/ui/today/desk', { headers: session.headers })).json() as { confirmations: { id: string }[]; sessions: { upcoming: { id: string; status: string }[] } }
      expect(afterConfirm.confirmations.some((row) => row.id === sessionId)).toBe(false)
      expect(afterConfirm.sessions.upcoming.find((row) => row.id === sessionId)?.status).toBe('confirmed')
      const focusKey = desk.focus[0]?.key
      expect(focusKey).toBeTruthy()
      const dismissed = await app.request('/api/ui/desk-state', { method: 'POST', headers: session.headers, body: JSON.stringify({ key: focusKey, action: 'dismiss' }) })
      expect(dismissed.status).toBe(200)
      const afterDismiss = await (await app.request('/api/ui/today/desk', { headers: session.headers })).json() as { focus: { key: string }[] }
      expect(afterDismiss.focus.some((row) => row.key === focusKey)).toBe(false)
      const drafted = await app.request(`/api/ui/renewals/${packageId}/draft`, { method: 'POST', headers: session.headers })
      expect(drafted.status).toBe(200)
      const drafts = await world.db.select().from(textDrafts).where(eq(textDrafts.clientId, world.clientId))
      expect(drafts.some((row) => row.purpose === 'renewal' && row.status === 'pending' && !row.draftText.includes('@'))).toBe(true)
      const queue = await (await app.request('/api/ui/approvals', { headers: session.headers })).json() as { cards: { detail: { draftText?: string } }[] }
      expect(queue.cards.some((card) => card.detail.draftText?.includes('nearly finished'))).toBe(true)
    } finally {
      await world.close()
    }
  })

  it('keeps watch links and persists a recommended action', async () => {
    const world = await makeWorld()
    try {
      const briefId = id()
      const itemId = id()
      await world.db.insert(watchBriefs).values({
        id: briefId, tenantId: world.tenantId, businessId: world.outreachId, watch: 'peptide', weekOf: '2026-12-21',
        briefText: 'Read https://example.com/paper before Friday.', actions: ['Skim the methods'],
      })
      await world.db.insert(watchItems).values({
        id: itemId, tenantId: world.tenantId, businessId: world.outreachId, watch: 'peptide', category: 'Paper',
        title: 'A small review', summary: 'Short', sourceUrl: 'https://example.com/paper', foundDate: '2026-12-21',
      })
      const app = createApp(async () => world.db)
      const session = await login(app)
      const watch = await (await app.request('/api/ui/watches/peptide', { headers: session.headers })).json() as {
        brief: { text: string; actions: { key: string; text: string }[] }
        items: { id: string; category: string | null; sourceUrl: string | null }[]
      }
      expect(watch.brief.text).toContain('https://example.com/paper')
      expect(watch.brief.actions[0]?.text).toBe('Skim the methods')
      expect(watch.items[0]?.sourceUrl).toBe('https://example.com/paper')
      expect(watch.items[0]?.category).toBe('Paper')
      const done = await app.request('/api/ui/desk-state', { method: 'POST', headers: session.headers, body: JSON.stringify({ key: watch.brief.actions[0].key, action: 'done' }) })
      expect(done.status).toBe(200)
      const after = await (await app.request('/api/ui/watches/peptide', { headers: session.headers })).json() as { brief: { actions: { key: string }[] } }
      expect(after.brief.actions).toHaveLength(0)
      const trading = await app.request('/api/ui/trading', { headers: session.headers })
      expect(trading.status).toBe(200)
      const practice = (await world.db.select().from(businesses).where(eq(businesses.id, world.practiceId)))[0]
      expect(practice.kind).toBe('practice')
    } finally {
      await world.close()
    }
  })
})
