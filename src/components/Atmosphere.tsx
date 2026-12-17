import { useEffect } from 'react'

function applyMode() {
  const root = document.documentElement
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const cores = navigator.hardwareConcurrency || 8
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory
  const lite = reduce || cores <= 4 || (typeof memory === 'number' && memory <= 2)
  root.dataset.motion = reduce ? 'reduce' : 'full'
  root.dataset.lite = lite ? '1' : '0'
  return reduce
}

export function Atmosphere() {
  if (typeof document !== 'undefined') applyMode()
  useEffect(() => {
    const reduce = applyMode()
    const root = document.documentElement
    if (reduce) return
    const set = (x: number, y: number) => {
      root.style.setProperty('--px', x.toFixed(3))
      root.style.setProperty('--py', y.toFixed(3))
    }
    const onPointer = (event: PointerEvent) => {
      set((event.clientX / window.innerWidth - 0.5) * 2, (event.clientY / window.innerHeight - 0.5) * 2)
    }
    const onTilt = (event: DeviceOrientationEvent) => {
      const gamma = event.gamma ?? 0
      const beta = event.beta ?? 0
      set(Math.max(-1, Math.min(1, gamma / 28)), Math.max(-1, Math.min(1, (beta - 35) / 32)))
    }
    window.addEventListener('pointermove', onPointer, { passive: true })
    window.addEventListener('deviceorientation', onTilt)
    return () => {
      window.removeEventListener('pointermove', onPointer)
      window.removeEventListener('deviceorientation', onTilt)
    }
  }, [])
  return (
    <div className="sky" aria-hidden="true">
      <div className="volume a" />
      <div className="volume b" />
      <div className="volume c" />
      <div className="volume d" />
      <div className="grid-floor" />
      <div className="scan" />
      <div className="grain" />
    </div>
  )
}
