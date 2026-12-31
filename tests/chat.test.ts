import { afterEach, describe, expect, it } from 'vitest'
import { postChat } from '../server/domain/chat'
import { putSecret } from '../server/domain/records'
import { hmacHex } from '../server/lib'
import { botMessages } from '../server/schema'
import { makeWorld, type World } from './helpers'

describe('chat wake webhook', () => {
  let world: World | undefined
  afterEach(async () => {
    await world?.close()
    world = undefined
  })

  it('sends X-Talos-Signature and X-Hub-Signature-256 with the same HMAC', async () => {
    world = await makeWorld()
    await putSecret(world.db, world.tenantId, 'hermes_webhook_url', 'https://hooks.example/wake')
    await putSecret(world.db, world.tenantId, 'hermes_webhook_secret', 'wake-secret')
    const now = new Date('2026-12-30T12:00:00.000Z')
    let captured: { url: string; headers: Headers; body: string } | undefined
    const fetchImpl: typeof fetch = async (input, init) => {
      captured = { url: String(input), headers: new Headers(init?.headers), body: String(init?.body ?? '') }
      return new Response('ok', { status: 200 })
    }
    const result = await postChat(world.db, {
      tenantId: world.tenantId,
      userId: world.userId,
      to: 'hermes',
      text: 'Please look at the queue.',
      clientMsgId: 'chat-wake-1',
      fetchImpl,
    }, now)
    expect(result.ok).toBe(true)
    expect(captured?.url).toBe('https://hooks.example/wake')
    expect(captured?.body).toBe(JSON.stringify({
      event: 'bot_message.created',
      id: result.ok ? result.id : '',
      to: 'hermes',
      created_at: now.toISOString(),
    }))
    const expected = `sha256=${hmacHex('wake-secret', captured!.body)}`
    expect(captured?.headers.get('X-Talos-Signature')).toBe(expected)
    expect(captured?.headers.get('X-Hub-Signature-256')).toBe(expected)
    expect((await world.db.select().from(botMessages))[0]?.webhookStatus).toBe('ok')
  })

  it('computes hmacHex without the Node Buffer global', () => {
    const saved = globalThis.Buffer
    // Hosted Edge runtime does not expose Buffer. The wake signature must not need it.
    // @ts-expect-error intentional removal for the Deno-shaped runtime
    delete globalThis.Buffer
    try {
      expect(typeof Buffer).toBe('undefined')
      expect(hmacHex('wake-secret', '{"event":"bot_message.created"}')).toMatch(/^[0-9a-f]{64}$/)
    } finally {
      globalThis.Buffer = saved
    }
  })
})
