export type SessionBalance = {
  purchased: number
  used: number
  remaining: number
  over: number
}

export function sessionBalance(purchased: number, used: number): SessionBalance {
  const safePurchased = Number.isFinite(purchased) ? Math.max(0, Math.round(purchased)) : 0
  const safeUsed = Number.isFinite(used) ? Math.max(0, Math.round(used)) : 0
  return {
    purchased: safePurchased,
    used: safeUsed,
    remaining: Math.max(0, safePurchased - safeUsed),
    over: Math.max(0, safeUsed - safePurchased),
  }
}

/** Never returns a negative remaining count. */
export function remainingLabel(purchased: number, used: number): string {
  const balance = sessionBalance(purchased, used)
  if (balance.over > 0) return `${balance.purchased} of ${balance.purchased} used, +${balance.over} over`
  return `${balance.remaining} of ${balance.purchased} sessions left`
}

export function leftCount(purchased: number, used: number): number {
  return sessionBalance(purchased, used).remaining
}

export function progressPct(purchased: number, used: number): number {
  const balance = sessionBalance(purchased, used)
  if (balance.purchased <= 0) return 0
  return Math.max(0, Math.min(100, Math.round((Math.min(balance.used, balance.purchased) / balance.purchased) * 100)))
}

export function packageStatus(purchased: number, used: number, pending = false): string {
  if (pending) return 'Pending renewal'
  const balance = sessionBalance(purchased, used)
  if (balance.over > 0) return `${balance.purchased} of ${balance.purchased} used, +${balance.over} over`
  if (balance.remaining > 0) return `${balance.remaining} remaining`
  return 'Package complete'
}
