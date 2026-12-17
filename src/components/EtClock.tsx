import { useEffect, useState } from 'react'
import { formatEt } from '../lib/clock'

export function EtClock() {
  const [label, setLabel] = useState(() => formatEt(new Date()))
  useEffect(() => {
    const timer = window.setInterval(() => setLabel(formatEt(new Date())), 1000)
    return () => window.clearInterval(timer)
  }, [])
  return <time className="et-clock" dateTime={label}>{label}</time>
}
