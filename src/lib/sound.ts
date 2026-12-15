const KEY = 'talos-sound'

let context: AudioContext | null = null

export function soundEnabled(): boolean {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export function setSoundEnabled(on: boolean): void {
  localStorage.setItem(KEY, on ? '1' : '0')
}

export function playTone(kind: 'tick' | 'confirm' | 'open'): void {
  if (!soundEnabled()) return
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AudioCtx) return
  context ??= new AudioCtx()
  if (context.state === 'suspended') void context.resume()
  const now = context.currentTime
  const osc = context.createOscillator()
  const gain = context.createGain()
  const freq = kind === 'confirm' ? 660 : kind === 'open' ? 420 : 520
  osc.type = 'sine'
  osc.frequency.setValueAtTime(freq, now)
  if (kind === 'confirm') osc.frequency.exponentialRampToValueAtTime(880, now + 0.12)
  gain.gain.setValueAtTime(0.0001, now)
  gain.gain.exponentialRampToValueAtTime(0.04, now + 0.02)
  gain.gain.exponentialRampToValueAtTime(0.0001, now + (kind === 'confirm' ? 0.22 : 0.09))
  osc.connect(gain)
  gain.connect(context.destination)
  osc.start(now)
  osc.stop(now + 0.24)
}
