import { describe, expect, it } from 'vitest'
import { formatEt } from '../src/lib/clock'

describe('Eastern clock', () => {
  it('renders America/New_York even when the runtime zone is UTC', () => {
    expect(formatEt(new Date('2026-12-15T15:00:00.000Z'))).toBe('10:00:00 ET')
    expect(formatEt(new Date('2026-07-15T15:00:00.000Z'))).toBe('11:00:00 ET')
  })
})
