import { describe, expect, it } from 'vitest'
import { DateTime } from 'luxon'
import { containsEmail, containsFullName, containsPhone, evaluateQuietHours, sha256Hex } from '../server/lib'

describe('quiet hours', () => {
  const zone = 'America/New_York'
  const at = (iso: string) => DateTime.fromISO(iso, { zone: 'utc' }).toJSDate()

  it('is closed before 8:00 and opens at 8:00', () => {
    const before = evaluateQuietHours(at('2026-01-15T12:59:00Z'), zone, 8, 21)
    expect(before.open).toBe(false)
    expect(before.sendAfter?.toISOString()).toBe('2026-01-15T13:00:00.000Z')
    expect(evaluateQuietHours(at('2026-01-15T13:00:00Z'), zone, 8, 21).open).toBe(true)
  })

  it('closes at 21:00 and schedules the next morning', () => {
    const night = evaluateQuietHours(at('2026-01-16T02:00:00Z'), zone, 8, 21)
    expect(night.open).toBe(false)
    expect(night.sendAfter?.toISOString()).toBe('2026-01-16T13:00:00.000Z')
    expect(evaluateQuietHours(at('2026-01-16T01:59:00Z'), zone, 8, 21).open).toBe(true)
  })

  it('uses daylight time in July', () => {
    expect(evaluateQuietHours(at('2026-07-15T11:59:00Z'), zone, 8, 21).open).toBe(false)
    expect(evaluateQuietHours(at('2026-07-15T12:00:00Z'), zone, 8, 21).open).toBe(true)
  })
})

describe('contact detection and hashes', () => {
  it('hashes the exact bytes', () => {
    expect(sha256Hex('Hello')).not.toBe(sha256Hex('Hello '))
    expect(sha256Hex('Café')).toBe(sha256Hex('Café'))
  })

  it('finds phones and emails and ignores long invoice numbers', () => {
    expect(containsPhone('call (555) 555-0100')).toBe(true)
    expect(containsPhone('555-555-0100')).toBe(true)
    expect(containsPhone('+44 7700 900123')).toBe(true)
    expect(containsPhone('5555550100')).toBe(true)
    expect(containsPhone('order 100200300400')).toBe(false)
    expect(containsPhone('invoice 12345')).toBe(false)
    expect(containsEmail('write ada@example.com')).toBe(true)
    expect(containsFullName('Hello Mara Ellison', 'Mara Ellison')).toBe(true)
    expect(containsFullName('Hello Mara', 'Mara Ellison')).toBe(false)
  })
})
