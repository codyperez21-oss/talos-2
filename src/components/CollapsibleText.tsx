import { useId, useLayoutEffect, useRef, useState } from 'react'

function textOverflows(el: HTMLElement, lines: number): boolean {
  const width = el.clientWidth
  if (!width) return false
  const clone = el.cloneNode(true) as HTMLElement
  clone.classList.add('is-clamped')
  clone.style.setProperty('--clamp-lines', String(lines))
  clone.style.position = 'absolute'
  clone.style.visibility = 'hidden'
  clone.style.pointerEvents = 'none'
  clone.style.width = `${width}px`
  clone.style.height = 'auto'
  el.parentElement?.appendChild(clone)
  const overflows = clone.scrollHeight - clone.clientHeight > 1
  clone.remove()
  return overflows
}

export function CollapsibleText({
  text,
  lines = 2,
  className,
}: {
  text: string
  lines?: number
  className?: string
}) {
  const id = useId()
  const wrapRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLParagraphElement>(null)
  const [open, setOpen] = useState(false)
  const [overflows, setOverflows] = useState(false)

  useLayoutEffect(() => {
    const wrap = wrapRef.current
    const body = bodyRef.current
    if (!wrap || !body) return

    const measure = () => {
      const next = textOverflows(body, lines)
      setOverflows(next)
      if (!next) setOpen(false)
    }

    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(wrap)
    return () => observer.disconnect()
  }, [text, lines])

  if (!text) return null

  return (
    <div ref={wrapRef} className={className ? `collapsible-text ${className}` : 'collapsible-text'}>
      <p
        id={id}
        ref={bodyRef}
        className={open ? 'collapsible-text-body' : 'collapsible-text-body is-clamped'}
        style={{ ['--clamp-lines' as string]: String(lines) }}
      >
        {text}
      </p>
      {overflows ? (
        <button
          type="button"
          className="collapsible-text-toggle"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? 'Show less' : 'Show more'}
        </button>
      ) : null}
    </div>
  )
}
