function Icon({ glyph }: { glyph: string }) {
  const mark = glyph.trim().toUpperCase()
  const pen = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  if (mark === 'Ψ') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path {...pen} d="M3 13c2.2-5 5.2-5 7.2-1.2C12.4 8 15.6 8 21 13" />
        <path {...pen} d="M8 13.2c.2 3.4 1.6 6 4 7 2.4-1 3.8-3.6 4-7" />
        <path {...pen} d="M12 7.5v3" />
      </svg>
    )
  }
  if (mark === 'Χ' || mark === 'X') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path {...pen} d="M12 3.5v17" />
        <path {...pen} d="M12 7.5c3.4 0 3.4 3.2 0 3.2s-3.4 3.3 0 3.3" />
      </svg>
    )
  }
  if (mark === 'Α' || mark === 'A') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle {...pen} cx="12" cy="12" r="3.1" />
        <path {...pen} d="M12 2.8v2.2M12 19v2.2M2.8 12h2.2M19 12h2.2M5.4 5.4l1.6 1.6M17 17l1.6 1.6M18.6 5.4 17 7M7 17l-1.6 1.6" />
      </svg>
    )
  }
  if (mark === 'Φ') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path {...pen} d="M12 20.5c-4.2-1.8-6.2-5.6-6.2-9.6 2.2.8 4.2.6 6.2-1.4" />
        <path {...pen} d="M12 20.5c4.2-1.8 6.2-5.6 6.2-9.6-2.2.8-4.2.6-6.2-1.4" />
        <path {...pen} d="M8.2 10.2c.5 1.3.2 2.3-.6 3.2M15.8 10.2c-.5 1.3-.2 2.3.6 3.2" />
      </svg>
    )
  }
  if (mark === 'Ε' || mark === 'E') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path {...pen} d="M7 7h10M8.6 7v11M15.4 7v11M6.2 18h11.6" />
        <path {...pen} d="M12 3.2V7" />
        <path {...pen} d="M9.4 3.6h5.2" />
      </svg>
    )
  }
  if (mark === 'Τ' || mark === 'T') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle {...pen} cx="12" cy="12" r="6.5" />
        <circle {...pen} cx="12" cy="12" r="1.4" />
        <path {...pen} d="M12 5.5v2.4M12 16.1V18.5M5.5 12h2.4M16.1 12H18.5" />
      </svg>
    )
  }
  if (mark === 'Η' || mark === 'H') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path {...pen} d="M12 21c-3.8-2.2-5-5.6-3.2-8.4 1 1.8 2.2 1.8 3.2.6C11 10.2 12.2 8 13.6 6c.2 2.6 1.2 3.8 2.2 4.8 2 2.2 2.8 4.8.2 10.2" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path {...pen} d="M5 16.5 12 5.5l6.5 8.5H15" />
      <circle cx="5" cy="16.5" r="1.2" fill="currentColor" />
      <circle cx="12" cy="5.5" r="1.2" fill="currentColor" />
      <circle cx="18.5" cy="14" r="1.2" fill="currentColor" />
    </svg>
  )
}

export function Mark({ glyph, hue = 36 }: { glyph: string; hue?: number }) {
  return (
    <span className="mark" style={{ ['--hue' as string]: String(hue) }} aria-hidden="true">
      <Icon glyph={glyph} />
    </span>
  )
}
