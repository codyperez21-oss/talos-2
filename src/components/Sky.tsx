import { useEffect, useRef } from 'react'

type Star = { x: number; y: number; r: number; a: number; speed: number; gold: boolean; tw: number }

function mulberry32(seed: number) {
  let state = seed
  return () => {
    state |= 0
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function field(): Star[] {
  const rand = mulberry32(15)
  return Array.from({ length: 86 }, () => ({
    x: rand(),
    y: rand(),
    r: rand() > 0.92 ? 1.7 : rand() > 0.7 ? 1.15 : 0.7,
    a: 0.25 + rand() * 0.65,
    speed: 0.000008 + rand() * 0.00002,
    gold: rand() > 0.82,
    tw: rand() * Math.PI * 2,
  }))
}

export function Sky() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const context = canvas.getContext('2d')
    if (!context) return
    const stars = field()
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let frame = 0
    let running = true
    const resize = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.floor(window.innerWidth * ratio)
      canvas.height = Math.floor(window.innerHeight * ratio)
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
    }
    const draw = (time: number) => {
      if (!running) return
      const width = window.innerWidth
      const height = window.innerHeight
      context.clearRect(0, 0, width, height)
      for (const star of stars) {
        const y = ((star.y + (reduce ? 0 : time * star.speed)) % 1) * height
        const twinkle = reduce ? 1 : 0.65 + Math.sin(time / 900 + star.tw) * 0.35
        context.globalAlpha = star.a * twinkle
        context.fillStyle = star.gold ? '#e7c78f' : '#f7f2ea'
        context.beginPath()
        context.arc(star.x * width, y, star.r, 0, Math.PI * 2)
        context.fill()
      }
      context.globalAlpha = 1
      if (!reduce && !document.hidden) frame = requestAnimationFrame(draw)
    }
    resize()
    frame = requestAnimationFrame(draw)
    window.addEventListener('resize', resize)
    return () => {
      running = false
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', resize)
    }
  }, [])
  return (
    <div className="sky" aria-hidden="true">
      <canvas ref={ref} />
      <div className="nebula" />
      <div className="marble" />
      <svg className="colonnade" viewBox="0 0 220 900" preserveAspectRatio="xMaxYMid slice">
        <g fill="none" stroke="#e7c78f" strokeWidth="1.2">
          <path d="M24 70 H62 M30 70 V840 M56 70 V840 M24 840 H62" />
          <path d="M86 36 H146 M94 36 V870 M138 36 V870 M86 870 H146" />
          <path d="M168 90 H208 M174 90 V810 M202 90 V810 M168 810 H208" />
        </g>
      </svg>
    </div>
  )
}
