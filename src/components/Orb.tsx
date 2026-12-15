import { useEffect, useRef } from 'react'

export function Orb({ hue = 36, label = 'Oracle' }: { hue?: number; label?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const context = canvas.getContext('2d')
    if (!context) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let frame = 0
    let running = true
    const draw = (time: number) => {
      if (!running) return
      const size = canvas.width
      context.clearRect(0, 0, size, size)
      const pulse = reduce ? 0 : Math.sin(time / 900) * 4
      const gradient = context.createRadialGradient(size / 2, size / 2, 8, size / 2, size / 2, size / 2)
      gradient.addColorStop(0, `hsla(${hue}, 70%, 72%, 0.95)`)
      gradient.addColorStop(0.45, `hsla(${hue}, 55%, 42%, 0.55)`)
      gradient.addColorStop(1, 'rgba(0,0,0,0)')
      context.fillStyle = gradient
      context.beginPath()
      context.arc(size / 2, size / 2, size * 0.34 + pulse, 0, Math.PI * 2)
      context.fill()
      context.strokeStyle = `hsla(${hue}, 60%, 75%, 0.7)`
      context.lineWidth = 1.2
      context.beginPath()
      context.ellipse(size / 2, size / 2, size * 0.28, size * 0.1 + pulse / 3, time / 4000, 0, Math.PI * 2)
      context.stroke()
      if (!reduce && !document.hidden) frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => {
      running = false
      cancelAnimationFrame(frame)
    }
  }, [hue])
  return <canvas ref={ref} className="orb" width={180} height={180} role="img" aria-label={label} />
}
