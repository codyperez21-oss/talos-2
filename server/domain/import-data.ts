import { and, eq } from 'drizzle-orm'
import type { Db } from '../db.ts'
import { id, toE164 } from '../lib.ts'
import {
  blockedAddresses, businesses, clientNotes, clients, clinics, clinicTouchpoints, documents, leadEvents, leads,
  nidoItems, nidoLog, packages, payments, practiceSessions, watchBriefs, watchItems, weeklyReports,
  type WeeklyMetric,
} from '../schema.ts'

type Row = Record<string, unknown>

function text(row: Row, keys: string[]): string | null {
  for (const key of keys) {
    const value = row[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  }
  return null
}

function num(row: Row, keys: string[]): number | null {
  const value = text(row, keys)
  if (value == null) return null
  const parsed = Number(value.replace(/[$,]/g, ''))
  return Number.isFinite(parsed) ? parsed : null
}

function cents(row: Row, keys: string[]): number | null {
  const value = num(row, keys)
  if (value == null) return null
  return value > 1000 ? Math.round(value) : Math.round(value * 100)
}

function rowsOf(value: unknown): Row[] {
  return Array.isArray(value) ? value.filter((row): row is Row => !!row && typeof row === 'object' && !Array.isArray(row)) : []
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = []
  let current = ''
  let quoted = false
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    if (char === '"') {
      if (quoted && line[index + 1] === '"') { current += '"'; index += 1 }
      else quoted = !quoted
    } else if (char === ',' && !quoted) {
      cells.push(current)
      current = ''
    } else current += char
  }
  cells.push(current)
  return cells
}

function parseCsv(source: string): Row[] {
  const lines = source.split(/\r?\n/).filter((line) => line.trim())
  if (lines.length < 2) return []
  const headers = splitCsvLine(lines[0]).map((cell) => cell.trim())
  return lines.slice(1).map((line) => {
    const cells = splitCsvLine(line)
    const row: Row = {}
    headers.forEach((header, index) => { if (header) row[header] = cells[index]?.trim() ?? '' })
    return row
  })
}

function sessionStatus(value: string | null): string {
  if (value === 'completed') return 'completed'
  if (value === 'no_show' || value === 'no-show' || value === 'noshow') return 'no_show'
  if (value === 'canceled' || value === 'cancelled') return 'canceled'
  return 'scheduled'
}

function renewalStatus(value: string | null): string {
  if (value === 'ended' || value === 'archived' || value === 'inactive') return 'archived'
  return 'active'
}

function bucketOf(row: Row): 'client-evaluations' | 'philosophy' | 'nido' | null {
  const raw = (text(row, ['bucket', 'target_type', 'targetType', 'doc_type', 'kind']) ?? '').toLowerCase()
  if (raw === 'client-evaluations' || raw === 'client_evaluation' || raw === 'evaluation') return 'client-evaluations'
  if (raw === 'philosophy' || raw === 'philosophy-documents') return 'philosophy'
  if (raw === 'nido') return 'nido'
  if (text(row, ['client_id', 'client'])) return 'client-evaluations'
  return null
}

export type ImportPayload = {
  businessSlug?: string
  clients?: Row[]
  sessions?: Row[]
  practice_sessions?: Row[]
  packages?: Row[]
  clinics?: Row[]
  leads?: Row[]
  payments?: Row[]
  client_notes?: Row[]
  clientNotes?: Row[]
  documents?: Row[]
  clinic_touchpoints?: Row[]
  clinicTouchpoints?: Row[]
  lead_events?: Row[]
  leadEvents?: Row[]
  blocked_addresses?: Row[]
  blockedAddresses?: Row[]
  nido_items?: Row[]
  nidoItems?: Row[]
  nido_log?: Row[]
  nidoLog?: Row[]
  watch_items?: Row[]
  watchItems?: Row[]
  watch_briefs?: Row[]
  watchBriefs?: Row[]
  weekly_reports?: Row[]
  weeklyReports?: Row[]
  csv?: Record<string, string>
  data?: ImportPayload
  tables?: ImportPayload
}

export type ImportPreview = {
  clients: number
  sessions: number
  packages: number
  clinics: number
  leads: number
  payments: number
  notes: number
  documents: number
  touchpoints: number
  leadEvents: number
  blocked: number
  nidoItems: number
  nidoLog: number
  watchItems: number
  watchBriefs: number
  weeklyReports: number
  warnings: string[]
  routed: { practice: string | null; outreach: string | null; venture: string | null }
}

function flatten(payload: ImportPayload): ImportPayload {
  const nested = payload.data ?? payload.tables
  const merged: ImportPayload = nested && typeof nested === 'object' ? { ...nested, ...payload, data: undefined, tables: undefined } : { ...payload }
  if (merged.csv && typeof merged.csv === 'object') {
    for (const [key, value] of Object.entries(merged.csv)) {
      if (typeof value === 'string' && !rowsOf((merged as Record<string, unknown>)[key]).length) {
        (merged as Record<string, unknown>)[key] = parseCsv(value)
      }
    }
  }
  return merged
}

export async function importWorkspace(db: Db, tenantId: string, raw: ImportPayload, dryRun: boolean): Promise<ImportPreview | { error: string }> {
  const payload = flatten(raw)
  const slug = payload.businessSlug
  if (!slug) return { error: 'business_required' }
  const named = (await db.select().from(businesses).where(and(eq(businesses.tenantId, tenantId), eq(businesses.slug, slug))))[0]
  if (!named) return { error: 'unknown_business' }
  const all = await db.select().from(businesses).where(eq(businesses.tenantId, tenantId))
  const practice = named.kind === 'practice' ? named : all.find((row) => row.kind === 'practice') ?? null
  const outreach = named.kind === 'outreach' ? named : all.find((row) => row.kind === 'outreach') ?? null
  const venture = named.kind === 'venture' ? named : all.find((row) => row.kind === 'venture') ?? null
  const warnings: string[] = []
  const run = async (tx: Db): Promise<ImportPreview> => {
    const clientIds = new Map<string, string>()
    const packageIds = new Map<string, string>()
    const sessionIds = new Map<string, string>()
    const clinicIds = new Map<string, string>()
    const leadIds = new Map<string, string>()
    const practiceRows = practice ? await tx.select().from(clients).where(eq(clients.businessId, practice.id)) : []
    for (const row of practiceRows) {
      if (row.externalId) clientIds.set(row.externalId, row.id)
      clientIds.set(row.name.toLowerCase(), row.id)
    }
    let clientCount = 0
    let noteCount = 0
    const clientRows = rowsOf(payload.clients)
    if (clientRows.length && !practice) warnings.push('clients_need_practice')
    for (const row of practice ? clientRows : []) {
      const externalId = text(row, ['id', 'client_id', 'external_id'])
      const name = text(row, ['name', 'full_name', 'client_name'])
      if (!name) { warnings.push('client_missing_name'); continue }
      const phone = toE164(text(row, ['phone', 'mobile', 'phone_number']) ?? '')
      const values = {
        name,
        phone,
        email: text(row, ['email']),
        clientType: text(row, ['client_type', 'type']) === 'training' ? 'training' : 'recovery',
        billingMode: text(row, ['billing_mode', 'billing']) === 'per_session' ? 'per_session' : 'package',
        status: text(row, ['status']) === 'inactive' ? 'inactive' : 'active',
        address: text(row, ['address']),
        statusSummary: text(row, ['status_summary']),
        updatedAt: new Date(),
      }
      let clientId = externalId ? clientIds.get(externalId) : undefined
      if (!clientId) {
        const namedClient = practiceRows.find((item) => item.name.toLowerCase() === name.toLowerCase() && (phone ? item.phone === phone : !item.phone))
        clientId = namedClient?.id
      }
      if (clientId) await tx.update(clients).set(values).where(eq(clients.id, clientId))
      else {
        clientId = id()
        await tx.insert(clients).values({ id: clientId, tenantId, businessId: practice!.id, externalId, ...values })
        practiceRows.push({ id: clientId, name, phone, externalId } as typeof practiceRows[number])
      }
      if (externalId) clientIds.set(externalId, clientId)
      clientIds.set(name.toLowerCase(), clientId)
      const inline = text(row, ['notes', 'nonclinical_notes'])
      if (inline) {
        const prior = (await tx.select().from(clientNotes).where(and(eq(clientNotes.clientId, clientId), eq(clientNotes.body, inline))))[0]
        if (!prior) {
          await tx.insert(clientNotes).values({ id: id(), tenantId, clientId, body: inline })
          noteCount += 1
        }
      }
      clientCount += 1
    }
    for (const row of [...rowsOf(payload.client_notes), ...rowsOf(payload.clientNotes)]) {
      const clientKey = text(row, ['client_id', 'client', 'client_name'])
      const clientId = clientKey ? clientIds.get(clientKey) ?? clientIds.get(clientKey.toLowerCase()) : null
      const body = text(row, ['body', 'note', 'notes'])
      if (!clientId || !body) { warnings.push('note_unknown_client'); continue }
      const externalId = text(row, ['id', 'note_id', 'external_id'])
      const existing = externalId
        ? (await tx.select().from(clientNotes).where(and(eq(clientNotes.tenantId, tenantId), eq(clientNotes.externalId, externalId))))[0]
        : (await tx.select().from(clientNotes).where(and(eq(clientNotes.clientId, clientId), eq(clientNotes.body, body))))[0]
      if (existing) await tx.update(clientNotes).set({ body, clientId }).where(eq(clientNotes.id, existing.id))
      else await tx.insert(clientNotes).values({ id: id(), tenantId, clientId, externalId, body })
      noteCount += 1
    }
    let packageCount = 0
    for (const row of rowsOf(payload.packages)) {
      if (!practice) { warnings.push('package_needs_practice'); continue }
      const clientKey = text(row, ['client_id', 'client', 'client_name'])
      const clientId = clientKey ? clientIds.get(clientKey) ?? clientIds.get(clientKey.toLowerCase()) : null
      if (!clientId) { warnings.push('package_unknown_client'); continue }
      const externalId = text(row, ['id', 'package_id', 'external_id'])
      const values = {
        sessionType: text(row, ['session_type', 'type', 'name']) === 'training' ? 'training' : 'recovery',
        sessionsPurchased: num(row, ['sessions_purchased', 'purchased', 'total_sessions', 'sessions']) ?? 1,
        sessionsUsed: num(row, ['sessions_used', 'used']) ?? 0,
        priceCents: cents(row, ['price_cents', 'price', 'amount_paid', 'amount']),
        travelFeeCents: cents(row, ['travel_fee_cents', 'travel_fee']) ?? 0,
        purchasedOn: text(row, ['purchased_on', 'start_date', 'date']),
        renewalStatus: renewalStatus(text(row, ['renewal_status', 'status'])),
        notes: text(row, ['notes', 'note']),
      }
      const existing = externalId
        ? (await tx.select().from(packages).where(and(eq(packages.businessId, practice.id), eq(packages.externalId, externalId))))[0]
        : (await tx.select().from(packages).where(and(eq(packages.clientId, clientId), eq(packages.purchasedOn, values.purchasedOn ?? ''), eq(packages.sessionsPurchased, values.sessionsPurchased))))[0]
      if (existing) {
        await tx.update(packages).set(values).where(eq(packages.id, existing.id))
        if (externalId) packageIds.set(externalId, existing.id)
        packageIds.set(existing.id, existing.id)
      } else {
        const packageId = id()
        await tx.insert(packages).values({ id: packageId, tenantId, businessId: practice.id, clientId, externalId, ...values })
        if (externalId) packageIds.set(externalId, packageId)
      }
      packageCount += 1
    }
    let sessionCount = 0
    const sessionRows = [...rowsOf(payload.sessions), ...rowsOf(payload.practice_sessions)]
    for (const row of sessionRows) {
      if (!practice) { warnings.push('session_needs_practice'); continue }
      const clientKey = text(row, ['client_id', 'client', 'client_name'])
      const clientId = clientKey ? clientIds.get(clientKey) ?? clientIds.get(clientKey.toLowerCase()) : null
      if (!clientId) { warnings.push('session_unknown_client'); continue }
      const start = text(row, ['starts_at', 'start', 'date', 'started_at'])
      const startsAt = start ? new Date(start) : null
      if (!startsAt || Number.isNaN(startsAt.getTime())) { warnings.push('session_missing_time'); continue }
      const externalId = text(row, ['id', 'session_id', 'external_id'])
      const packageKey = text(row, ['package_id', 'package'])
      const values = {
        sessionType: text(row, ['session_type', 'type']) === 'training' ? 'training' : 'recovery',
        startsAt,
        status: sessionStatus(text(row, ['status'])),
        location: text(row, ['location']),
        nonclinicalNote: text(row, ['note', 'notes']),
        travelFeeCents: cents(row, ['travel_fee_cents', 'travel_fee']) ?? 0,
        packageId: packageKey ? packageIds.get(packageKey) ?? null : null,
      }
      const existing = externalId
        ? (await tx.select().from(practiceSessions).where(and(eq(practiceSessions.businessId, practice.id), eq(practiceSessions.externalId, externalId))))[0]
        : (await tx.select().from(practiceSessions).where(and(eq(practiceSessions.clientId, clientId), eq(practiceSessions.startsAt, startsAt))))[0]
      if (existing) {
        await tx.update(practiceSessions).set(values).where(eq(practiceSessions.id, existing.id))
        if (externalId) sessionIds.set(externalId, existing.id)
      } else {
        const sessionId = id()
        await tx.insert(practiceSessions).values({ id: sessionId, tenantId, businessId: practice.id, clientId, externalId, ...values })
        if (externalId) sessionIds.set(externalId, sessionId)
      }
      sessionCount += 1
    }
    let paymentCount = 0
    for (const row of rowsOf(payload.payments)) {
      if (!practice) continue
      const clientKey = text(row, ['client_id', 'client', 'client_name'])
      const clientId = clientKey ? clientIds.get(clientKey) ?? clientIds.get(clientKey.toLowerCase()) : null
      if (!clientId) { warnings.push('payment_unknown_client'); continue }
      const externalId = text(row, ['id', 'payment_id', 'external_id'])
      const packageKey = text(row, ['package_id', 'package'])
      const sessionKey = text(row, ['session_id', 'session'])
      const amountCents = cents(row, ['amount_cents', 'amount']) ?? 0
      const values = {
        label: text(row, ['label']) ?? text(row, ['method']) ?? 'Payment',
        amountCents,
        paidCents: cents(row, ['paid_cents', 'paid']) ?? amountCents,
        method: text(row, ['method']),
        paidOn: text(row, ['paid_on', 'date']),
        note: text(row, ['note', 'notes']),
        packageId: packageKey ? packageIds.get(packageKey) ?? null : null,
        sessionId: sessionKey ? sessionIds.get(sessionKey) ?? null : null,
      }
      const existing = externalId
        ? (await tx.select().from(payments).where(and(eq(payments.businessId, practice.id), eq(payments.externalId, externalId))))[0]
        : null
      if (existing) await tx.update(payments).set(values).where(eq(payments.id, existing.id))
      else {
        const same = (await tx.select().from(payments).where(and(eq(payments.clientId, clientId), eq(payments.amountCents, amountCents), eq(payments.label, values.label))))[0]
        if (same && !externalId) await tx.update(payments).set(values).where(eq(payments.id, same.id))
        else await tx.insert(payments).values({ id: id(), tenantId, businessId: practice.id, clientId, externalId, ...values })
      }
      paymentCount += 1
    }
    let documentCount = 0
    const knownDocs = await tx.select().from(documents).where(eq(documents.tenantId, tenantId))
    for (const row of rowsOf(payload.documents)) {
      const bucket = bucketOf(row)
      const fileName = text(row, ['file_name', 'fileName', 'name'])
      if (!bucket || !fileName) { warnings.push('document_missing_file'); continue }
      const clientKey = text(row, ['client_id', 'client'])
      const clientId = clientKey ? clientIds.get(clientKey) ?? clientIds.get(clientKey.toLowerCase()) : null
      let businessId: string | null = null
      let ownerType = 'business'
      let ownerId: string | null = null
      let category = text(row, ['category'])
      if (bucket === 'client-evaluations') {
        if (!clientId || !practice) { warnings.push('document_unknown_client'); continue }
        businessId = practice.id
        ownerType = 'client'
        ownerId = clientId
        category = category ?? 'evaluation'
      } else if (bucket === 'philosophy') {
        if (!practice) { warnings.push('document_needs_practice'); continue }
        businessId = practice.id
        ownerId = practice.id
        category = category === 'recovery' ? 'recovery' : 'training'
      } else {
        if (!venture) { warnings.push('document_needs_venture'); continue }
        businessId = venture.id
        ownerId = venture.id
        category = category ?? 'document'
      }
      const externalId = text(row, ['id', 'document_id', 'external_id'])
      const content = text(row, ['content_base64', 'contentBase64'])
      const values = {
        fileName,
        mime: text(row, ['mime', 'content_type']) ?? 'application/octet-stream',
        category,
        bucket,
        storagePath: text(row, ['storage_path', 'file_path', 'path']),
        byteSize: num(row, ['byte_size', 'size']),
        contentBase64: content && content.length < 12_000_000 ? content.replace(/^data:[^,]*,/, '') : null,
      }
      const existing = knownDocs.find((item) => (externalId && item.externalId === externalId) || (!externalId && item.ownerId === ownerId && item.fileName === fileName && item.bucket === bucket))
      if (existing) {
        await tx.update(documents).set(values).where(eq(documents.id, existing.id))
      } else {
        const documentId = id()
        await tx.insert(documents).values({ id: documentId, tenantId, businessId, ownerType, ownerId, externalId, ...values })
        knownDocs.push({ id: documentId, externalId, ownerId, fileName, bucket } as typeof knownDocs[number])
      }
      documentCount += 1
    }
    let clinicCount = 0
    const clinicRows = outreach ? await tx.select().from(clinics).where(eq(clinics.businessId, outreach.id)) : []
    for (const row of clinicRows) if (row.externalId) clinicIds.set(row.externalId, row.id)
    if (rowsOf(payload.clinics).length && !outreach) warnings.push('clinics_need_outreach')
    for (const row of outreach ? rowsOf(payload.clinics) : []) {
      const name = text(row, ['name', 'clinic_name'])
      if (!name) continue
      const externalId = text(row, ['id', 'clinic_id', 'external_id'])
      const city = text(row, ['city'])
      const state = text(row, ['state'])
      const values = {
        name,
        address: text(row, ['address']) ?? ([city, state].filter(Boolean).join(', ') || null),
        status: text(row, ['status']) === 'inactive' ? 'inactive' : 'active',
        contactName: text(row, ['contact_name', 'contact']),
        phone: text(row, ['phone']),
        email: text(row, ['email']),
      }
      const existing = externalId
        ? clinicRows.find((item) => item.externalId === externalId)
        : clinicRows.find((item) => item.name.toLowerCase() === name.toLowerCase())
      if (existing) {
        await tx.update(clinics).set(values).where(eq(clinics.id, existing.id))
        clinicIds.set(existing.id, existing.id)
        if (externalId) clinicIds.set(externalId, existing.id)
        clinicIds.set(name.toLowerCase(), existing.id)
      } else {
        const clinicId = id()
        await tx.insert(clinics).values({ id: clinicId, tenantId, businessId: outreach!.id, externalId, ...values })
        clinicRows.push({ id: clinicId, name, externalId } as typeof clinicRows[number])
        if (externalId) clinicIds.set(externalId, clinicId)
        clinicIds.set(name.toLowerCase(), clinicId)
      }
      clinicCount += 1
    }
    let touchCount = 0
    for (const row of [...rowsOf(payload.clinic_touchpoints), ...rowsOf(payload.clinicTouchpoints)]) {
      const clinicKey = text(row, ['clinic_id', 'clinic', 'clinic_name'])
      const clinicId = clinicKey ? clinicIds.get(clinicKey) ?? clinicIds.get(clinicKey.toLowerCase()) : null
      const happenedOn = text(row, ['happened_on', 'date', 'touched_on'])
      if (!clinicId || !happenedOn) { warnings.push('touchpoint_unknown_clinic'); continue }
      const notes = text(row, ['notes', 'note']) ?? ''
      const externalId = text(row, ['id', 'touchpoint_id', 'external_id'])
      const existing = externalId
        ? (await tx.select().from(clinicTouchpoints).where(and(eq(clinicTouchpoints.tenantId, tenantId), eq(clinicTouchpoints.externalId, externalId))))[0]
        : (await tx.select().from(clinicTouchpoints).where(and(eq(clinicTouchpoints.clinicId, clinicId), eq(clinicTouchpoints.happenedOn, happenedOn), eq(clinicTouchpoints.notes, notes))))[0]
      const values = { happenedOn, notes, source: text(row, ['source']) ?? 'import' }
      if (existing) await tx.update(clinicTouchpoints).set(values).where(eq(clinicTouchpoints.id, existing.id))
      else await tx.insert(clinicTouchpoints).values({ id: id(), tenantId, clinicId, externalId, ...values })
      touchCount += 1
    }
    let leadCount = 0
    if (rowsOf(payload.leads).length && !outreach) warnings.push('leads_need_outreach')
    for (const row of outreach ? rowsOf(payload.leads) : []) {
      const externalId = text(row, ['id', 'lead_id', 'external_id'])
      const name = text(row, ['name', 'clinic_name', 'practice_name'])
      if (!externalId || !name) { warnings.push('lead_missing_id'); continue }
      const values = {
        practiceName: name,
        city: text(row, ['city']),
        territory: text(row, ['territory']),
        status: text(row, ['status']) ?? 'cold',
        publicEmail: text(row, ['email', 'public_email']),
        phone: text(row, ['phone']),
        website: text(row, ['website']),
        address: text(row, ['address']),
        notes: text(row, ['notes']),
        updatedAt: new Date(),
      }
      const existing = (await tx.select().from(leads).where(and(eq(leads.businessId, outreach!.id), eq(leads.externalId, externalId))))[0]
      if (existing) {
        await tx.update(leads).set(values).where(eq(leads.id, existing.id))
        leadIds.set(externalId, existing.id)
      } else {
        const leadId = id()
        await tx.insert(leads).values({ id: leadId, tenantId, businessId: outreach!.id, externalId, ...values })
        leadIds.set(externalId, leadId)
      }
      leadCount += 1
    }
    const existingLeads = outreach ? await tx.select().from(leads).where(eq(leads.businessId, outreach.id)) : []
    for (const row of existingLeads) leadIds.set(row.externalId, row.id)
    let leadEventCount = 0
    for (const row of [...rowsOf(payload.lead_events), ...rowsOf(payload.leadEvents)]) {
      const leadKey = text(row, ['lead_id', 'lead', 'external_id'])
      const leadId = leadKey ? leadIds.get(leadKey) : null
      const eventType = text(row, ['event_type', 'type'])
      if (!leadId || !eventType) { warnings.push('lead_event_unknown'); continue }
      const summary = text(row, ['summary'])
      const eventKey = text(row, ['event_key', 'id', 'event_id']) ?? `${leadId}:${eventType}:${summary ?? ''}`
      const values = { eventType, summary, note: text(row, ['note', 'notes']), source: text(row, ['source']) ?? 'import', eventKey }
      const existing = (await tx.select().from(leadEvents).where(and(eq(leadEvents.leadId, leadId), eq(leadEvents.eventKey, eventKey))))[0]
      if (existing) await tx.update(leadEvents).set(values).where(eq(leadEvents.id, existing.id))
      else await tx.insert(leadEvents).values({ id: id(), tenantId, leadId, ...values })
      leadEventCount += 1
    }
    let blockedCount = 0
    if ([...rowsOf(payload.blocked_addresses), ...rowsOf(payload.blockedAddresses)].length && !outreach) warnings.push('blocked_need_outreach')
    for (const row of outreach ? [...rowsOf(payload.blocked_addresses), ...rowsOf(payload.blockedAddresses)] : []) {
      const email = text(row, ['email', 'address'])?.toLowerCase()
      if (!email) continue
      const reason = text(row, ['reason'])
      const existing = (await tx.select().from(blockedAddresses).where(and(eq(blockedAddresses.businessId, outreach!.id), eq(blockedAddresses.email, email))))[0]
      if (existing) await tx.update(blockedAddresses).set({ reason }).where(eq(blockedAddresses.id, existing.id))
      else await tx.insert(blockedAddresses).values({ id: id(), tenantId, businessId: outreach!.id, email, reason })
      blockedCount += 1
    }
    let nidoItemCount = 0
    let nidoLogCount = 0
    const nidoItemRows = [...rowsOf(payload.nido_items), ...rowsOf(payload.nidoItems)]
    const nidoLogRows = [...rowsOf(payload.nido_log), ...rowsOf(payload.nidoLog)]
    if ((nidoItemRows.length || nidoLogRows.length) && !venture) warnings.push('nido_needs_venture')
    for (const row of venture ? nidoItemRows : []) {
      const itemText = text(row, ['text', 'item', 'title'])
      if (!itemText) continue
      const category = text(row, ['category']) ?? 'General'
      const externalId = text(row, ['id', 'external_id'])
      const values = { category, text: itemText, status: text(row, ['status']) ?? 'pending', sortOrder: num(row, ['sort_order', 'sort']) ?? 0 }
      const existing = externalId
        ? (await tx.select().from(nidoItems).where(and(eq(nidoItems.tenantId, tenantId), eq(nidoItems.externalId, externalId))))[0]
        : (await tx.select().from(nidoItems).where(and(eq(nidoItems.businessId, venture!.id), eq(nidoItems.category, category), eq(nidoItems.text, itemText))))[0]
      if (existing) await tx.update(nidoItems).set(values).where(eq(nidoItems.id, existing.id))
      else await tx.insert(nidoItems).values({ id: id(), tenantId, businessId: venture!.id, externalId, ...values })
      nidoItemCount += 1
    }
    for (const row of venture ? nidoLogRows : []) {
      const happenedOn = text(row, ['happened_on', 'date'])
      if (!happenedOn) continue
      const notes = text(row, ['notes', 'note']) ?? ''
      const contact = text(row, ['contact'])
      const externalId = text(row, ['id', 'external_id'])
      const values = { category: text(row, ['category']) ?? '', happenedOn, contact, notes }
      const existing = externalId
        ? (await tx.select().from(nidoLog).where(and(eq(nidoLog.tenantId, tenantId), eq(nidoLog.externalId, externalId))))[0]
        : (await tx.select().from(nidoLog).where(and(eq(nidoLog.businessId, venture!.id), eq(nidoLog.happenedOn, happenedOn), eq(nidoLog.notes, notes))))[0]
      if (existing) await tx.update(nidoLog).set(values).where(eq(nidoLog.id, existing.id))
      else await tx.insert(nidoLog).values({ id: id(), tenantId, businessId: venture!.id, externalId, ...values })
      nidoLogCount += 1
    }
    let watchItemCount = 0
    let watchBriefCount = 0
    for (const row of [...rowsOf(payload.watch_items), ...rowsOf(payload.watchItems)]) {
      const title = text(row, ['title'])
      const watch = text(row, ['watch']) ?? 'recovery'
      if (!title) continue
      const business = bizBySlug(all, text(row, ['business_slug', 'business'])) ?? (watch === 'clinic' ? outreach : practice)
      if (!business) { warnings.push('watch_needs_business'); continue }
      const externalId = text(row, ['id', 'external_id'])
      const foundDate = text(row, ['found_date', 'date'])
      const values = { watch, category: text(row, ['category']), title, summary: text(row, ['summary']) ?? '', sourceUrl: text(row, ['source_url', 'url']), foundDate }
      const existing = externalId
        ? (await tx.select().from(watchItems).where(and(eq(watchItems.tenantId, tenantId), eq(watchItems.externalId, externalId))))[0]
        : (await tx.select().from(watchItems).where(and(eq(watchItems.businessId, business.id), eq(watchItems.watch, watch), eq(watchItems.title, title))))[0]
      if (existing) await tx.update(watchItems).set(values).where(eq(watchItems.id, existing.id))
      else await tx.insert(watchItems).values({ id: id(), tenantId, businessId: business.id, externalId, ...values })
      watchItemCount += 1
    }
    for (const row of [...rowsOf(payload.watch_briefs), ...rowsOf(payload.watchBriefs)]) {
      const watch = text(row, ['watch']) ?? 'recovery'
      const weekOf = text(row, ['week_of', 'week'])
      if (!weekOf) continue
      const business = bizBySlug(all, text(row, ['business_slug', 'business'])) ?? practice
      if (!business) continue
      const values = { briefText: text(row, ['brief_text', 'brief', 'summary']) ?? '', actions: Array.isArray(row.actions) ? row.actions.filter((item): item is string => typeof item === 'string') : [] }
      const existing = (await tx.select().from(watchBriefs).where(and(eq(watchBriefs.tenantId, tenantId), eq(watchBriefs.businessId, business.id), eq(watchBriefs.watch, watch), eq(watchBriefs.weekOf, weekOf))))[0]
      if (existing) await tx.update(watchBriefs).set(values).where(eq(watchBriefs.id, existing.id))
      else await tx.insert(watchBriefs).values({ id: id(), tenantId, businessId: business.id, watch, weekOf, ...values })
      watchBriefCount += 1
    }
    let weeklyCount = 0
    for (const row of [...rowsOf(payload.weekly_reports), ...rowsOf(payload.weeklyReports)]) {
      const botSlug = text(row, ['bot_slug', 'bot', 'slug'])
      const weekOf = text(row, ['week_of', 'week'])
      if (!botSlug || !weekOf) { warnings.push('weekly_missing_key'); continue }
      const business = bizBySlug(all, text(row, ['business_slug', 'business']))
      const metrics = (row.metrics && typeof row.metrics === 'object' && !Array.isArray(row.metrics) ? row.metrics : {}) as Record<string, WeeklyMetric>
      const values = {
        businessId: business?.id ?? null,
        title: text(row, ['title']) ?? '',
        summary: text(row, ['summary']) ?? '',
        metrics,
        testMode: false,
      }
      const existing = (await tx.select().from(weeklyReports).where(and(eq(weeklyReports.tenantId, tenantId), eq(weeklyReports.botSlug, botSlug), eq(weeklyReports.weekOf, weekOf))))[0]
      if (existing) await tx.update(weeklyReports).set(values).where(eq(weeklyReports.id, existing.id))
      else await tx.insert(weeklyReports).values({ id: id(), tenantId, botSlug, weekOf, ...values })
      weeklyCount += 1
    }
    return {
      clients: clientCount,
      sessions: sessionCount,
      packages: packageCount,
      clinics: clinicCount,
      leads: leadCount,
      payments: paymentCount,
      notes: noteCount,
      documents: documentCount,
      touchpoints: touchCount,
      leadEvents: leadEventCount,
      blocked: blockedCount,
      nidoItems: nidoItemCount,
      nidoLog: nidoLogCount,
      watchItems: watchItemCount,
      watchBriefs: watchBriefCount,
      weeklyReports: weeklyCount,
      warnings,
      routed: { practice: practice?.slug ?? null, outreach: outreach?.slug ?? null, venture: venture?.slug ?? null },
    }
  }
  if (dryRun) {
    let preview: ImportPreview | null = null
    try {
      await db.transaction(async (tx) => {
        preview = await run(tx as unknown as Db)
        throw new Error('dry_run')
      })
    } catch (error) {
      if (error instanceof Error && error.message === 'dry_run' && preview) return preview
      throw error
    }
  }
  return run(db)
}

function bizBySlug(rows: { id: string; slug: string }[], slug: string | null) {
  if (!slug) return null
  return rows.find((row) => row.slug === slug) ?? null
}
