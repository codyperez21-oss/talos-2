import { describe, expect, it } from 'vitest'
import { quoteForDay, toneLabel } from '../shared/quote'

describe('daily quote', () => {
  const rows = [
    { body: 'a', tone: 'calm' },
    { body: 'b', tone: 'motivate' },
    { body: 'c', tone: 'focus' },
    { body: 'd', tone: 'focus' },
  ]

  it('returns the same quote for the same day and null when none are active', () => {
    expect(quoteForDay(rows, '2026-12-15')).toEqual(quoteForDay(rows, '2026-12-15'))
    expect(quoteForDay([], '2026-12-15')).toBeNull()
  })

  it('can advance when the calendar day changes', () => {
    const first = quoteForDay(rows, '2026-12-15')
    const later = ['2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19'].map((day) => quoteForDay(rows, day))
    expect(later.some((row) => row?.body !== first?.body)).toBe(true)
  })

  it('uses the home labels', () => {
    expect(toneLabel('calm')).toBe('A moment of calm')
    expect(toneLabel('motivate')).toBe("Today's push")
    expect(toneLabel('focus')).toBe('Stay the course')
    expect(toneLabel('steady')).toBe('A thought for today')
    expect(toneLabel(null)).toBe('A thought for today')
  })
})
