import { Mark } from './Mark'

export type OrbitNode = { name: string; glyph: string; hue: number; value: string; label: string }

export function Orbit({ nodes, center, caption }: { nodes: OrbitNode[]; center: string; caption: string }) {
  return (
    <div className="orbit" role="img" aria-label={`${center} ${caption}`}>
      <svg viewBox="0 0 360 360" aria-hidden="true">
        <ellipse className="orbit-ring" cx="180" cy="180" rx="132" ry="104" />
        <ellipse className="orbit-ring inner" cx="180" cy="180" rx="78" ry="60" />
        {Array.from({ length: 14 }, (_, index) => {
          const angle = (index / 14) * Math.PI * 2
          const x = 180 + Math.cos(angle) * 132
          const y = 180 + Math.sin(angle) * 104
          return <circle key={index} className="star-dot" cx={x} cy={y} r={index % 3 === 0 ? 1.8 : 1} />
        })}
      </svg>
      <div className="orbit-core">
        <strong>{center}</strong>
        <span>{caption}</span>
      </div>
      <div className="orbit-spin">
        {nodes.map((node, index) => {
          const angle = (index / Math.max(nodes.length, 1)) * Math.PI * 2 - Math.PI / 2
          const x = 50 + Math.cos(angle) * 36
          const y = 50 + Math.sin(angle) * 29
          return (
            <div key={node.name} className="orbit-node" style={{ left: `${x}%`, top: `${y}%` }}>
              <div className="orbit-counter">
                <Mark glyph={node.glyph} hue={node.hue} />
                <span>
                  <strong>{node.value}</strong>
                  <small>{node.name}</small>
                </span>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
