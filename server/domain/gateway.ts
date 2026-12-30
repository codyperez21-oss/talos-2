import { createHash } from 'node:crypto'
import { bytesToBase64, logInfo, utf8Bytes } from '../lib.ts'

export const GATEWAY_NOT_CONNECTED = "Texting isn't connected yet, add the gateway in Settings"

export type OutboundText = { id: string; to: string; text: string }
export type GatewaySendResult = { id: string; state: string }
export type GatewayHealth = {
  server: 'pass' | 'fail' | 'unknown'
  device: 'online' | 'stale' | 'unknown' | 'demo'
  detail: string
  lastSeen: string | null
}

export interface SmsGateway {
  send(input: OutboundText): Promise<GatewaySendResult>
  health(): Promise<GatewayHealth>
  registerWebhooks?(callbackUrl: string): Promise<{ registered: string[] }>
}

export class DisconnectedGateway implements SmsGateway {
  async send(): Promise<GatewaySendResult> {
    const error = new Error(GATEWAY_NOT_CONNECTED) as Error & { code?: string }
    error.code = 'not_configured'
    throw error
  }

  async health(): Promise<GatewayHealth> {
    return { server: 'fail', device: 'unknown', detail: GATEWAY_NOT_CONNECTED, lastSeen: null }
  }
}

export class MemoryGateway implements SmsGateway {
  calls: OutboundText[] = []
  mode: 'ok' | 'down' | 'timeout' = 'ok'

  async send(input: OutboundText): Promise<GatewaySendResult> {
    this.calls.push({ id: input.id, to: input.to, text: input.text })
    if (this.mode === 'timeout') {
      const error = new Error('timeout') as Error & { code?: string; name: string }
      error.code = 'timeout'
      error.name = 'TimeoutError'
      throw error
    }
    if (this.mode === 'down') {
      const error = new Error('gateway') as Error & { status?: number }
      error.status = 503
      throw error
    }
    return { id: input.id, state: 'Pending' }
  }

  async health(): Promise<GatewayHealth> {
    return { server: 'pass', device: 'demo', detail: 'Demo gateway. No phone is connected.', lastSeen: null }
  }
}

export function gatewayFailure(error: unknown): 'timeout' | 'rate' | 'rejected' | 'gateway' | 'not_configured' {
  const named = error as { code?: string; status?: number; name?: string }
  if (named.code === 'not_configured') return 'not_configured'
  if (named.code === 'timeout' || named.name === 'TimeoutError' || named.name === 'AbortError') return 'timeout'
  if (named.status === 429 || named.code === 'rate') return 'rate'
  if (named.status && named.status >= 400 && named.status < 500) return 'rejected'
  return 'gateway'
}

const CLOUD_BASE = 'https://api.sms-gate.app/3rdparty/v1'

export function createHttpGateway(options: {
  baseUrl?: string
  username: string
  password: string
  fetchImpl?: typeof fetch
}): SmsGateway {
  const fetchImpl = options.fetchImpl ?? fetch
  const base = (options.baseUrl || CLOUD_BASE).replace(/\/$/, '')
  const authorization = `Basic ${bytesToBase64(utf8Bytes(`${options.username}:${options.password}`))}`

  return {
    async send(input) {
      let response: Response
      try {
        response = await fetchImpl(`${base}/messages`, {
          method: 'POST',
          headers: { Authorization: authorization, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: input.id,
            textMessage: { text: input.text },
            phoneNumbers: [input.to],
            withDeliveryReport: true,
            ttl: 60 * 60,
          }),
          signal: AbortSignal.timeout(15_000),
        })
      } catch (error) {
        const wrapped = error as Error & { code?: string }
        if (wrapped.name === 'TimeoutError' || wrapped.name === 'AbortError') wrapped.code = 'timeout'
        throw wrapped
      }
      if (!response.ok) {
        const error = new Error('gateway') as Error & { status?: number }
        error.status = response.status
        throw error
      }
      const data = await response.json() as { id?: string; state?: string }
      return { id: data.id || input.id, state: data.state || 'Pending' }
    },
    async health() {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 8_000)
      try {
        const health = await fetchImpl(`${base}/health`, { headers: { Authorization: authorization }, signal: controller.signal })
        let device: GatewayHealth['device'] = 'unknown'
        let lastSeen: string | null = null
        const deviceResponse = await fetchImpl(`${base}/device`, { headers: { Authorization: authorization }, signal: controller.signal }).catch(() => null)
        if (deviceResponse?.ok) {
          const body = await deviceResponse.json() as { lastSeen?: string; last_seen?: string }
          lastSeen = body.lastSeen || body.last_seen || null
          if (lastSeen) {
            const age = Date.now() - new Date(lastSeen).getTime()
            device = age < 20 * 60 * 1000 ? 'online' : 'stale'
          }
        }
        return {
          server: health.ok ? 'pass' as const : 'fail' as const,
          device,
          detail: health.ok ? 'Gateway server responded.' : 'Gateway server did not respond.',
          lastSeen,
        }
      } catch {
        return { server: 'fail', device: 'unknown', detail: 'Gateway could not be reached.', lastSeen: null }
      } finally {
        clearTimeout(timer)
      }
    },
    async registerWebhooks(callbackUrl: string) {
      const registered: string[] = []
      for (const event of ['sms:sent', 'sms:delivered', 'sms:failed', 'system:ping']) {
        const response = await fetchImpl(`${base}/webhooks`, {
          method: 'POST',
          headers: { Authorization: authorization, 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: callbackUrl, event }),
          signal: AbortSignal.timeout(15_000),
        })
        if (response.ok) registered.push(event)
        else logInfo('sms.webhook_register_failed', { event, status: response.status })
      }
      return { registered }
    },
  }
}

export function basicKey(username: string, password: string): string {
  return createHash('sha256').update(`${username}:${password}`).digest('hex')
}
