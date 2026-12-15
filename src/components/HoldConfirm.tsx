import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'

export function HoldConfirm({ label, onConfirm }: { label: string; onConfirm: () => void }) {
  const [progress, setProgress] = useState(0)
  const frame = useRef(0)
  const fired = useRef(false)

  function finish() {
    if (fired.current) return
    fired.current = true
    setProgress(1)
    onConfirm()
  }

  function start(event: PointerEvent<HTMLButtonElement> | KeyboardEvent<HTMLButtonElement>) {
    if ('button' in event && event.button !== 0) return
    cancelAnimationFrame(frame.current)
    fired.current = false
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      finish()
      return
    }
    if ('pointerId' in event) event.currentTarget.setPointerCapture(event.pointerId)
    const began = performance.now()
    const tick = (now: number) => {
      const next = Math.min(1, (now - began) / 680)
      setProgress(next)
      if (next >= 1) finish()
      else frame.current = requestAnimationFrame(tick)
    }
    frame.current = requestAnimationFrame(tick)
  }

  function cancel() {
    cancelAnimationFrame(frame.current)
    if (!fired.current) setProgress(0)
  }

  return (
    <button
      type="button"
      className="solid hold"
      style={{ ['--p' as string]: String(progress) }}
      onPointerDown={start}
      onPointerUp={cancel}
      onPointerCancel={cancel}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          if (progress === 0) start(event)
        }
      }}
      onKeyUp={(event) => {
        if (event.key === 'Enter' || event.key === ' ') cancel()
      }}
    >
      <svg className="hold-ring" viewBox="0 0 36 36" aria-hidden="true">
        <circle cx="18" cy="18" r="15" />
      </svg>
      {progress > 0 && progress < 1 ? 'Hold' : label}
    </button>
  )
}
