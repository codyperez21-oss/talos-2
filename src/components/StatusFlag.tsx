import type { ReactNode } from 'react'

type Kind = 'overdue' | 'failed' | 'blocked' | 'past-due'

const PATH: Record<Kind, string> = {
  overdue: 'M8 3.2v5.1l3 1.8M8 14.2A6.2 6.2 0 1 1 8 1.8a6.2 6.2 0 0 1 0 12.4Z',
  'past-due': 'M8 3.2v5.1l3 1.8M8 14.2A6.2 6.2 0 1 1 8 1.8a6.2 6.2 0 0 1 0 12.4Z',
  failed: 'M8 4.2v4.4M8 11.4h.01M8 14.2A6.2 6.2 0 1 1 8 1.8a6.2 6.2 0 0 1 0 12.4Z',
  blocked: 'M4.1 4.1 11.9 11.9M8 14.2A6.2 6.2 0 1 1 8 1.8a6.2 6.2 0 0 1 0 12.4Z',
}

export function StatusFlag({ kind, children, className }: { kind: Kind; children: ReactNode; className?: string }) {
  return (
    <span className={className ? `status-flag ${className}` : 'status-flag'}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d={PATH[kind]} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {children}
    </span>
  )
}
