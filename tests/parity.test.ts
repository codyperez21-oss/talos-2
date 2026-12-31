import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { DateTime } from 'luxon'
import { createApp } from '../server/http/app'
import { startMagicLink } from '../server/domain/auth'
import { generateDayAfter, generateDayBeforeConfirmations } from '../server/domain/tick'
import { submitSessionNotes } from '../server/domain/session-notes'
import { todayDesk } from '../server/domain/today-desk'
import { loadQueue } from '../server/domain/queue'
import { ingest } from '../server/domain/ingest'
import { decide } from '../server/domain/approvals'
import { putSecret } from '../server/domain/records'
import { hmacHex, id, sha256Hex } from '../server/lib'
import {
  auditLog, botMessages, briefs, businesses, clientNotes, clients, commissionOrders, outreachBatches, outreachDrafts,
  packages, practiceSessions, textDrafts,
} from '../server/schema'
import { makeWorld, type World } from './helpers'
import { directionsUrl } from '../src/lib/maps'

const ZONE = 'America/New_York'

function et(isoLocal: string): Date {
  return DateTime.fromISO(isoLocal, { zone: ZONE }).toJSDate()
}

async function login(world: World) {
  const app = createApp(async () => world.db)
  const started = await startMagicLink(world.db, 'ada@example.com')
  const headers = { 'content-type': 'application/json', 'x-talos-request': '1', 'x-talos-device': 'paritydevice1' }
  const consume = await app.request('/api/auth/magic/consume', { method: 'POST', headers, body: JSON.stringify({ token: started!.token }) })
  const cookie = (consume.headers.get('set-cookie') ?? '').split(';')[0]
  return { app, headers: { ...headers, cookie } }
}

describe('talos 1 parity gaps', () => {
  let world: World
  afterEach(async () => {
    if (!world) return
    await world.close()
    world = undefined as unknown as World
  })

  it('ships matching additive migrations', () => {
    const app = readFileSync('server/migrations/0009_parity_gaps.sql', 'utf8')
    const remote = readFileSync('supabase/migrations/20261231220010_parity_gaps.sql', 'utf8')
    expect(app).toBe(remote)
    expect(app).toContain('notes_submitted_at')
    expect(app).not.toMatch(/DROP|DELETE FROM/i)
  })

  it('drafts day-after check-ins for training and recovery after 9 AM ET', async () => {
    world = await makeWorld()
    await world.db.update(businesses).set({ config: { review_line: 'Review: https://example.com/review' } }).where(eq(businesses.id, world.practiceId))
    const morning = et('2026-12-31T09:05:00')
    const before = et('2026-12-31T08:50:00')
    await world.db.insert(practiceSessions).values([
      { id: 'train-1', tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientTwoId, startsAt: et('2026-12-30T18:00:00'), sessionType: 'training', status: 'completed' },
      { id: 'rec-1', tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId, startsAt: et('2026-12-30T16:00:00'), sessionType: 'recovery', status: 'completed' },
    ])
    expect(await generateDayAfter(world.db, before)).toBe(0)
    expect(await generateDayAfter(world.db, morning)).toBe(2)
    expect(await generateDayAfter(world.db, morning)).toBe(0)
    const drafts = await world.db.select().from(textDrafts)
    expect(drafts.map((row) => row.draftKey).sort()).toEqual(['dayafter-rec-1', 'dayafter-train-1'])
    expect(drafts.every((row) => row.status === 'pending' && row.purpose === 'day_after_checkin')).toBe(true)
    const first = drafts.find((row) => row.draftKey === 'dayafter-rec-1')
    expect(first?.draftText).toContain('https://example.com/review')
    await world.db.insert(practiceSessions).values({
      id: 'rec-2', tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId, startsAt: et('2026-12-30T19:00:00'), sessionType: 'recovery', status: 'completed',
    })
    await generateDayAfter(world.db, morning)
    const later = (await world.db.select().from(textDrafts).where(eq(textDrafts.draftKey, 'dayafter-rec-2')))[0]
    expect(later?.draftText.includes('https://example.com/review')).toBe(false)
  })

  it('counts an ET-evening session on the ET date and flags a missing phone', async () => {
    world = await makeWorld()
    await world.db.update(clients).set({ phone: null }).where(eq(clients.id, world.clientId))
    await world.db.insert(practiceSessions).values({
      id: 'eve-1', tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId,
      startsAt: et('2026-12-30T21:30:00'), sessionType: 'recovery', status: 'completed',
    })
    const morning = et('2026-12-31T09:10:00')
    expect(await generateDayAfter(world.db, morning)).toBe(0)
    const desk = await todayDesk(world.db, world.tenantId, morning)
    expect(desk.focus.some((item) => item.title.includes('no phone for the day-after check-in'))).toBe(true)
  })

  it('drafts tomorrow confirmations at 6 PM ET and records the client reply', async () => {
    world = await makeWorld()
    await world.db.insert(practiceSessions).values([
      { id: 'tmr-1', tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId, startsAt: et('2027-01-01T10:00:00'), sessionType: 'recovery', status: 'scheduled', location: '14 Cedar Court' },
      { id: 'today-1', tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientTwoId, startsAt: et('2026-12-31T15:00:00'), sessionType: 'training', status: 'scheduled' },
    ])
    expect(await generateDayBeforeConfirmations(world.db, et('2026-12-31T17:50:00'))).toBe(0)
    expect(await generateDayBeforeConfirmations(world.db, et('2026-12-31T18:05:00'))).toBe(1)
    expect(await generateDayBeforeConfirmations(world.db, et('2026-12-31T18:20:00'))).toBe(0)
    const draft = (await world.db.select().from(textDrafts).where(eq(textDrafts.draftKey, 'confirm-tmr-1')))[0]
    expect(draft?.status).toBe('approved')
    expect(draft?.sendState).toBe('pending_release')
    expect(draft?.purpose).toBe('session_confirmation')
    expect(draft?.draftText).toContain('Mara')
    expect(draft?.draftText).toContain('14 Cedar Court')
    expect(draft?.expiresAt?.toISOString()).toBe(et('2027-01-01T10:00:00').toISOString())
    const { app, headers } = await login(world)
    const yes = await app.request('/api/ui/sessions/tmr-1/reply', { method: 'POST', headers, body: JSON.stringify({ reply: 'yes' }) })
    expect(yes.status).toBe(200)
    const stored = (await world.db.select().from(practiceSessions).where(eq(practiceSessions.id, 'tmr-1')))[0]
    expect(stored?.confirmationReply).toBe('yes')
    expect(stored?.status).toBe('confirmed')
    const bad = await app.request('/api/ui/sessions/tmr-1/reply', { method: 'POST', headers, body: JSON.stringify({ reply: 'reschedule' }) })
    expect(bad.status).toBe(400)
    const moved = await app.request('/api/ui/sessions/tmr-1/reply', { method: 'POST', headers, body: JSON.stringify({ reply: 'reschedule', dates: 'Friday morning or Saturday' }) })
    expect(moved.status).toBe(200)
    const after = (await world.db.select().from(practiceSessions).where(eq(practiceSessions.id, 'tmr-1')))[0]
    expect(after?.confirmationReply).toBe('reschedule')
    expect(after?.confirmationRescheduleNote).toBe('Friday morning or Saturday')
    expect(after?.status).toBe('confirmed')
  })

  it('withdraws a pending confirmation when the session is canceled', async () => {
    world = await makeWorld()
    await world.db.update(businesses).set({ config: { auto_send_day_before: false } }).where(eq(businesses.id, world.practiceId))
    await world.db.insert(practiceSessions).values({
      id: 'tmr-2', tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId, startsAt: et('2027-01-01T11:00:00'), sessionType: 'recovery', status: 'scheduled',
    })
    await generateDayBeforeConfirmations(world.db, et('2026-12-31T18:10:00'))
    const pending = (await world.db.select().from(textDrafts).where(eq(textDrafts.draftKey, 'confirm-tmr-2')))[0]
    expect(pending?.status).toBe('pending')
    const { app, headers } = await login(world)
    await app.request('/api/ui/sessions/tmr-2', { method: 'PATCH', headers, body: JSON.stringify({ status: 'canceled' }) })
    const draft = (await world.db.select().from(textDrafts).where(eq(textDrafts.draftKey, 'confirm-tmr-2')))[0]
    expect(draft?.status).toBe('withdrawn')
    expect(draft?.withdrawReason).toBe('session changed')
  })

  it('auto-sends day-before confirmations by default and leaves day-after drafts pending', async () => {
    world = await makeWorld()
    await world.db.insert(practiceSessions).values([
      { id: 'auto-tmr', tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId, startsAt: et('2027-01-01T10:00:00'), sessionType: 'recovery', status: 'scheduled' },
      { id: 'auto-yday', tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientTwoId, startsAt: et('2026-12-30T16:00:00'), sessionType: 'training', status: 'completed' },
    ])
    await generateDayBeforeConfirmations(world.db, et('2026-12-31T18:05:00'))
    const confirmation = (await world.db.select().from(textDrafts).where(eq(textDrafts.draftKey, 'confirm-auto-tmr')))[0]
    expect(confirmation?.status).toBe('approved')
    expect(confirmation?.sendState).toBe('pending_release')
    await generateDayAfter(world.db, et('2026-12-31T09:10:00'))
    const checkin = (await world.db.select().from(textDrafts).where(eq(textDrafts.draftKey, 'dayafter-auto-yday')))[0]
    expect(checkin?.status).toBe('pending')
    expect(await generateDayBeforeConfirmations(world.db, et('2026-12-31T21:05:00'))).toBe(0)
  })

  it('sends session notes to Hermes and stores no note text', async () => {
    world = await makeWorld()
    await putSecret(world.db, world.tenantId, 'hermes_webhook_url', 'https://hooks.example/wake')
    await putSecret(world.db, world.tenantId, 'hermes_webhook_secret', 'wake-secret')
    await world.db.insert(practiceSessions).values({
      id: 'note-1', tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId,
      startsAt: et('2026-12-30T16:00:00'), sessionType: 'recovery', status: 'completed', notesDelivery: 'pending',
    })
    const secretNote = 'Worked on hip airplanes and a quiet cooldown.'
    let captured = ''
    const fetchImpl: typeof fetch = async (_input, init) => {
      captured = String(init?.body ?? '')
      const headers = new Headers(init?.headers)
      expect(headers.get('X-Hub-Signature-256')).toBe(`sha256=${hmacHex('wake-secret', captured)}`)
      expect(headers.get('X-Talos-Signature')).toBe(headers.get('X-Hub-Signature-256'))
      return new Response('ok', { status: 200 })
    }
    const sent = await submitSessionNotes(world.db, { tenantId: world.tenantId, sessionId: 'note-1', note: secretNote, focusTag: 'Mobility', fetchImpl })
    expect(sent.ok).toBe(true)
    expect(captured).toContain(secretNote)
    expect(JSON.parse(captured).type).toBe('session_note')
    const session = (await world.db.select().from(practiceSessions).where(eq(practiceSessions.id, 'note-1')))[0]
    expect(session?.notesFocusTag).toBe('Mobility')
    expect(session?.notesDelivery).toBe('delivered')
    expect(session?.nonclinicalNote ?? null).toBeNull()
    expect(JSON.stringify(await world.db.select().from(clientNotes))).not.toContain(secretNote)
    expect(JSON.stringify(await world.db.select().from(botMessages))).not.toContain(secretNote)
    expect(JSON.stringify(await world.db.select().from(auditLog))).not.toContain(secretNote)
    expect(JSON.stringify(session)).not.toContain(secretNote)
  })

  it('keeps the session completed when note delivery fails, and skip leaves a missing-notes item', async () => {
    world = await makeWorld()
    await putSecret(world.db, world.tenantId, 'hermes_webhook_url', 'https://hooks.example/wake')
    await putSecret(world.db, world.tenantId, 'hermes_webhook_secret', 'wake-secret')
    await world.db.insert(practiceSessions).values({
      id: 'note-2', tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientTwoId,
      startsAt: et('2026-12-30T16:00:00'), sessionType: 'training', status: 'completed',
    })
    const failed = await submitSessionNotes(world.db, {
      tenantId: world.tenantId, sessionId: 'note-2', note: 'Balance work', fetchImpl: async () => new Response('no', { status: 500 }),
    })
    expect(failed.ok).toBe(false)
    const session = (await world.db.select().from(practiceSessions).where(eq(practiceSessions.id, 'note-2')))[0]
    expect(session?.status).toBe('completed')
    expect(session?.notesDelivery).toBe('failed')
    const { app, headers } = await login(world)
    await world.db.insert(practiceSessions).values({
      id: 'note-3', tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId,
      startsAt: et('2026-12-30T11:00:00'), sessionType: 'recovery', status: 'scheduled',
    })
    await app.request('/api/ui/sessions/note-3', { method: 'PATCH', headers, body: JSON.stringify({ status: 'completed' }) })
    await app.request('/api/ui/sessions/note-3/notes/skip', { method: 'POST', headers })
    const desk = await todayDesk(world.db, world.tenantId, et('2026-12-31T10:00:00'))
    expect(desk.focus.some((item) => item.title.startsWith('Notes missing for Mara'))).toBe(true)
  })

  it('keeps a past uncompleted session on Today until it is answered', async () => {
    world = await makeWorld()
    const now = et('2026-12-31T16:00:00')
    await world.db.insert(practiceSessions).values({
      id: 'past-1', tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId,
      startsAt: et('2026-12-31T09:00:00'), sessionType: 'recovery', status: 'scheduled',
    })
    const desk = await todayDesk(world.db, world.tenantId, now)
    expect(desk.completions.some((row) => row.id === 'past-1' && row.title?.includes('Did Mara'))).toBe(true)
  })

  it('creates a renewal package from the confirmation answer', async () => {
    world = await makeWorld()
    const packageId = id()
    await world.db.insert(packages).values({
      id: packageId, tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId,
      sessionType: 'recovery', sessionsPurchased: 4, sessionsUsed: 4, priceCents: 40000, renewalStatus: 'active', purchasedOn: '2026-12-01',
    })
    const { app, headers } = await login(world)
    const saved = await app.request(`/api/ui/renewals/${packageId}/confirm`, {
      method: 'POST', headers, body: JSON.stringify({ sessions: 8, priceCents: 80000, travelFeeCents: 2000 }),
    })
    expect(saved.status).toBe(200)
    const packs = await world.db.select().from(packages).where(eq(packages.clientId, world.clientId))
    expect(packs.find((row) => row.id === packageId)?.renewalStatus).toBe('archived')
    expect(packs.some((row) => row.sessionsPurchased === 8 && row.priceCents === 80000 && row.travelFeeCents === 2000 && row.renewalStatus === 'active')).toBe(true)
  })

  it('lists queued texts and accepts stale approval with confirm', async () => {
    world = await makeWorld()
    const draftId = id()
    const text = 'See you tomorrow.'
    await world.db.insert(textDrafts).values({
      id: draftId, tenantId: world.tenantId, businessId: world.practiceId, draftKey: 'queued-1', clientId: world.clientId,
      recipientMode: 'single', purpose: 'operator', draftText: text, draftHash: sha256Hex(text), status: 'approved',
      sendState: 'queued', sendAfter: et('2027-01-01T08:00:00'), finalText: text, finalHash: sha256Hex(text),
    })
    const queue = await loadQueue(world.db, world.tenantId, et('2026-12-31T22:00:00'))
    expect(queue.cards.some((card) => card.family === 'delivery' && String(card.subtitle).includes('Queued until'))).toBe(true)
    const staleId = id()
    await world.db.insert(textDrafts).values({
      id: staleId, tenantId: world.tenantId, businessId: world.practiceId, draftKey: 'stale-1', clientId: world.clientId,
      recipientMode: 'single', purpose: 'day_after_checkin', draftText: text, draftHash: sha256Hex(text), status: 'pending',
      expiresAt: et('2026-12-30T09:00:00'),
    })
    const blocked = await decide(world.db, { tenantId: world.tenantId, userId: world.userId, family: 'text', id: staleId, action: 'approve', seen: sha256Hex(text) }, et('2026-12-31T10:00:00'))
    expect(blocked.ok).toBe(false)
    const sent = await decide(world.db, { tenantId: world.tenantId, userId: world.userId, family: 'text', id: staleId, action: 'approve', seen: sha256Hex(text), confirm: true }, et('2026-12-31T10:00:00'))
    expect(sent.ok).toBe(true)
  })

  it('upserts a morning brief from ingest and keeps Apollo envelopes working', async () => {
    world = await makeWorld()
    const first = await ingest(world.db, world.hermes, { request_id: 'brief-1', events: [{ type: 'morning_brief', date: '2026-12-31', body: 'Two sessions today.' }] })
    expect(first).toMatchObject({ accepted: 1 })
    const again = await ingest(world.db, world.hermes, { request_id: 'brief-2', events: [{ type: 'morning_brief', date: '2026-12-31', body: 'Two sessions today.' }] })
    expect(again).toMatchObject({ duplicates: 1 })
    expect((await world.db.select().from(briefs))[0]?.body).toBe('Two sessions today.')
    const apollo = await ingest(world.db, world.apollo, {
      request_id: 'apollo-keep-1',
      items: [{ type: 'lead_upsert', external_id: 'clinic-keep', practice_name: 'Keep Clinic', public_email: 'front@keep.example' }],
    })
    expect(apollo).toMatchObject({ accepted: 1 })
  })

  it('records call-ready from the lead desk and lists decided outreach batches', async () => {
    world = await makeWorld()
    const { app, headers } = await login(world)
    await ingest(world.db, world.apollo, {
      request_id: 'lead-ready-1',
      items: [{ type: 'lead_upsert', external_id: 'clinic-ready', practice_name: 'Ready Clinic', public_email: 'front@ready.example' }],
    })
    const lead = (await world.db.select().from(clients).where(eq(clients.id, world.clientId)))[0]
    expect(lead).toBeTruthy()
    const leads = await app.request('/api/ui/outreach', { headers })
    const payload = await leads.json() as { leads: { id: string; practiceName: string }[] }
    const ready = payload.leads.find((row) => row.practiceName === 'Ready Clinic')
    const marked = await app.request(`/api/ui/leads/${ready!.id}/action`, { method: 'POST', headers, body: JSON.stringify({ action: 'call_ready' }) })
    expect(marked.status).toBe(200)
    const batchId = id()
    await world.db.insert(outreachBatches).values({
      id: batchId, tenantId: world.tenantId, businessId: world.outreachId, batchKey: 'hist-1', label: 'Monday batch', status: 'approved', decidedAt: et('2026-12-30T12:00:00'),
    })
    await world.db.insert(outreachDrafts).values({
      id: id(), batchId, tenantId: world.tenantId, leadId: ready!.id, draftKey: 'd1', draftText: 'Hello', draftHash: sha256Hex('Hello'), status: 'sent',
    })
    const history = await (await app.request('/api/ui/outreach', { headers })).json() as { recentBatches: { label: string; sent: number }[] }
    expect(history.recentBatches.some((row) => row.label === 'Monday batch' && row.sent === 1)).toBe(true)
  })

  it('shows paid or pending commission status on a clinic order', async () => {
    world = await makeWorld()
    const clinicId = id()
    const { clinics } = await import('../server/schema')
    await world.db.insert(clinics).values({ id: clinicId, tenantId: world.tenantId, businessId: world.outreachId, name: 'Harbor Desk' })
    await world.db.insert(commissionOrders).values({
      id: id(), tenantId: world.tenantId, businessId: world.outreachId, clinicId, orderNumber: 'P-1', customer: 'Harbor Desk',
      orderDate: '2026-12-12', commissionStatus: 'pending', orderTotalCents: 10000, earnedCents: 1500, pendingCents: 1500,
    })
    const { app, headers } = await login(world)
    const detail = await (await app.request(`/api/ui/clinics/${clinicId}`, { headers })).json() as { orders: { commissionStatus: string | null }[] }
    expect(detail.orders[0]?.commissionStatus).toBe('pending')
  })

  it('builds a maps directions link from a location', () => {
    world = undefined as unknown as World
    expect(directionsUrl('14 Cedar Court')).toBe('https://www.google.com/maps/dir/?api=1&destination=14%20Cedar%20Court')
  })

  it('lets a coordinator record notes submitted without the note text', async () => {
    world = await makeWorld()
    await world.db.insert(practiceSessions).values({
      id: 'note-bot', tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId,
      startsAt: et('2026-12-30T16:00:00'), sessionType: 'recovery', status: 'completed',
    })
    const result = await ingest(world.db, world.hermes, {
      request_id: 'notes-bot-1',
      events: [{ type: 'session_notes_submitted', session_id: 'note-bot', focus_tag: 'Recovery' }],
    })
    expect(result).toMatchObject({ accepted: 1 })
    const session = (await world.db.select().from(practiceSessions).where(eq(practiceSessions.id, 'note-bot')))[0]
    expect(session?.notesFocusTag).toBe('Recovery')
    expect(session?.notesSubmittedAt).toBeTruthy()
  })
})
