import type { ReactNode } from 'react'

export function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="drawer-back" role="presentation" onClick={onClose}>
      <div className="drawer" role="dialog" aria-modal="true" aria-label={title} onClick={(event) => event.stopPropagation()}>
        <div className="drawer-top">
          <h3>{title}</h3>
          <button type="button" className="quiet" onClick={onClose}>Close</button>
        </div>
        {children}
      </div>
    </div>
  )
}
