import type { Db } from '../db.ts'
import type { Principal } from './access.ts'
import { proposeAppointment, rvltnDraft, withdrawDraft } from './ingest-practice.ts'
import {
  decisionAck, emailSent, leadReopened, messageAck, outreachDraft, replyReceived, socialBatch, statusChange, tradingSnapshot, upsertLead, weeklyReport,
} from './ingest-outreach.ts'
import { revenueSnapshot } from './ingest-revenue.ts'
import { morningBrief, sessionNotesSubmitted } from './ingest-briefs.ts'
import type { Outcome, PushNote } from './ingest-types.ts'

export type { Outcome, PushNote } from './ingest-types.ts'

export async function handleIngestEvent(db: Db, principal: Principal, event: Record<string, unknown>, testMode: boolean, now: Date, pushes: PushNote[]): Promise<Outcome> {
  switch (event.type) {
    case 'rvltn_text_draft_ready':
      return rvltnDraft(db, principal, event, testMode, now, pushes)
    case 'card_withdrawn':
    case 'rvltn_text_draft_withdrawn':
      return withdrawDraft(db, principal, event)
    case 'rvltn_appointment_proposed':
      return proposeAppointment(db, principal, event, testMode, now, pushes)
    case 'decision_ack':
      return decisionAck(db, principal, event, now)
    case 'draft_ready':
      return outreachDraft(db, principal, event, testMode, now, pushes)
    case 'reply_received':
      return replyReceived(db, principal, event, testMode, now, pushes)
    case 'lead_reopened':
    case 'lead_reopen':
      return leadReopened(db, principal, event, now)
    case 'lead_created':
    case 'lead_updated':
    case 'lead_upsert':
      return upsertLead(db, principal, event, testMode, now)
    case 'status_change':
      return statusChange(db, principal, event, testMode, now, pushes)
    case 'email_sent':
      return emailSent(db, principal, event, now)
    case 'social_batch_ready':
      return socialBatch(db, principal, event, testMode, now, pushes)
    case 'weekly_report':
      return weeklyReport(db, principal, event, testMode, now)
    case 'bot_message_ack':
      return messageAck(db, principal, event, now)
    case 'trading_snapshot':
      return tradingSnapshot(db, principal, event, now)
    case 'revenue_snapshot':
      return revenueSnapshot(db, principal, event)
    case 'morning_brief':
      return morningBrief(db, principal, event, now)
    case 'session_notes_submitted':
      return sessionNotesSubmitted(db, principal, event, now)
    default:
      return { kind: 'rejected', error: 'unknown_type' }
  }
}
