import { describe, expect, it } from 'vitest'
import { leftCount, packageStatus, progressPct, remainingLabel, sessionBalance } from '../src/lib/sessions'

describe('session remaining display', () => {
  it('never reports a negative remaining count', () => {
    expect(leftCount(4, 27)).toBe(0)
    expect(sessionBalance(4, 27).remaining).toBe(0)
    expect(remainingLabel(4, 27)).toBe('4 of 4 used, +23 over')
    expect(packageStatus(4, 27)).toBe('4 of 4 used, +23 over')
  })

  it('shows leftover sessions when the package is not exhausted', () => {
    expect(remainingLabel(8, 3)).toBe('5 of 8 sessions left')
    expect(packageStatus(8, 3)).toBe('5 remaining')
    expect(progressPct(8, 3)).toBe(38)
  })

  it('marks a finished package complete without going negative', () => {
    expect(remainingLabel(4, 4)).toBe('0 of 4 sessions left')
    expect(packageStatus(4, 4)).toBe('Package complete')
    expect(progressPct(4, 6)).toBe(100)
  })
})
