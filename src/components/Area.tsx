import { useId } from 'react'

export function Area({ points }: { points: { value: number }[] }) {
  const id = useId().replace(/:/g, '')
  if (points.length < 2) return null
  const width = 320
  const height = 92
  const max = Math.max(...points.map((point) => point.value))
  const min = Math.min(...points.map((point) => point.value))
  const span = max - min || Math.max(Math.abs(max), 1)
  const coords = points.map((point, index) => {
    const x = (index / (points.length - 1)) * (width - 16) + 8
    const y = height - 18 - ((point.value - min) / span) * (height - 32)
    return [x, y] as const
  })
  const line = coords.map((coord, index) => `${index ? 'L' : 'M'}${coord[0].toFixed(1)},${coord[1].toFixed(1)}`).join(' ')
  const last = coords[coords.length - 1]
  const area = `${line} L${last[0].toFixed(1)},${height - 10} L${coords[0][0].toFixed(1)},${height - 10} Z`
  return (
    <svg className="area" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Trend">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#f0d7a8" stopOpacity="0.72" />
          <stop offset="100%" stopColor="#e7c78f" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke="#f3e2c0" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      {coords.map(([x, y], index) => <circle key={index} cx={x} cy={y} r="2.6" fill="#fff6e4" />)}
    </svg>
  )
}
