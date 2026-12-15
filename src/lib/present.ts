import { useEffect, useState } from 'react'

export function humanLabel(label: string): string {
  const spaced = label.replace(/[_-]+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/\s+/g, ' ').trim()
  const words = spaced.split(' ')
  if (words.length === 1) return words[0].charAt(0).toUpperCase() + words[0].slice(1)
  return [words[0].charAt(0).toUpperCase() + words[0].slice(1).toLowerCase(), ...words.slice(1).map((word) => word.toLowerCase())].join(' ')
}

export function formatNum(value: number): string {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: Number.isInteger(value) ? 0 : 1 }).format(value)
}

export function waited(iso?: string): string {
  if (!iso) return ''
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
  if (mins < 1) return 'Just now'
  if (mins < 60) return `${mins}m waiting`
  const hours = Math.floor(mins / 60)
  if (hours < 48) return `${hours}h waiting`
  return `${Math.floor(hours / 24)}d waiting`
}

export function prettyPhone(phone: string | null): string {
  if (!phone) return ''
  const digits = phone.replace(/\D/g, '')
  if (digits.length === 11 && digits.startsWith('1')) {
    return `+1 (${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`
  }
  return phone
}

export function useCount(target: number): number {
  const [value, setValue] = useState(0)
  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduce) {
      setValue(target)
      return
    }
    const start = performance.now()
    let frame = 0
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / 700)
      const eased = 1 - (1 - t) ** 3
      setValue(target * eased)
      if (t < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [target])
  return value
}
