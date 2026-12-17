import { useEffect, useRef } from 'react'
import { Count } from './Count'

export type CoreRing = { id: string; label: string; value: string; count?: number; detail: string }

const VERT = `
attribute vec3 aPos;
uniform mat4 uMvp;
uniform float uSize;
void main() {
  gl_Position = uMvp * vec4(aPos, 1.0);
  gl_PointSize = uSize;
}`
const FRAG = `
precision mediump float;
uniform vec4 uColor;
void main() {
  gl_FragColor = uColor;
}`

function ident() {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
}
function mul(a: Float32Array, b: Float32Array) {
  const out = new Float32Array(16)
  for (let col = 0; col < 4; col += 1) {
    for (let row = 0; row < 4; row += 1) {
      out[col * 4 + row] = a[row] * b[col * 4] + a[4 + row] * b[col * 4 + 1] + a[8 + row] * b[col * 4 + 2] + a[12 + row] * b[col * 4 + 3]
    }
  }
  return out
}
function rotX(angle: number) {
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1])
}
function rotY(angle: number) {
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1])
}
function perspective(aspect: number) {
  const f = 1 / Math.tan(0.55)
  const near = 0.1
  const far = 20
  const nf = 1 / (near - far)
  const out = new Float32Array(16)
  out[0] = f / aspect
  out[5] = f
  out[10] = (far + near) * nf
  out[11] = -1
  out[14] = 2 * far * near * nf
  return out
}
function translateZ(z: number) {
  const m = ident()
  m[14] = z
  return m
}
function scale(size: number) {
  const m = ident()
  m[0] = size
  m[5] = size
  m[10] = size
  return m
}

function sphereLines(lats: number, lons: number) {
  const data: number[] = []
  const at = (lat: number, lon: number) => {
    const y = Math.sin(lat)
    const r = Math.cos(lat)
    return [r * Math.cos(lon), y, r * Math.sin(lon)]
  }
  for (let i = 1; i < lats; i += 1) {
    const lat = -Math.PI / 2 + (i * Math.PI) / lats
    for (let j = 0; j < lons; j += 1) {
      const a = at(lat, (j / lons) * Math.PI * 2)
      const b = at(lat, ((j + 1) / lons) * Math.PI * 2)
      data.push(...a, ...b)
    }
  }
  for (let j = 0; j < lons; j += 1) {
    const lon = (j / lons) * Math.PI * 2
    for (let i = 0; i < lats; i += 1) {
      const lat0 = -Math.PI / 2 + (i * Math.PI) / lats
      const lat1 = -Math.PI / 2 + ((i + 1) * Math.PI) / lats
      data.push(...at(lat0, lon), ...at(lat1, lon))
    }
  }
  return new Float32Array(data)
}

function ring(segments: number, radius: number) {
  const data: number[] = []
  for (let i = 0; i < segments; i += 1) {
    const a0 = (i / segments) * Math.PI * 2
    const a1 = ((i + 1) / segments) * Math.PI * 2
    data.push(Math.cos(a0) * radius, Math.sin(a0) * radius, 0, Math.cos(a1) * radius, Math.sin(a1) * radius, 0)
  }
  return new Float32Array(data)
}

function particles(count: number) {
  const data = new Float32Array(count * 3)
  for (let i = 0; i < count; i += 1) {
    const u = Math.random()
    const v = Math.random()
    const theta = 2 * Math.PI * u
    const phi = Math.acos(2 * v - 1)
    const r = 0.92 + Math.random() * 0.12
    data[i * 3] = r * Math.sin(phi) * Math.cos(theta)
    data[i * 3 + 1] = r * Math.cos(phi)
    data[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta)
  }
  return data
}

export function HoloCore({ rings, active, onPick, embedded = false }: { rings: CoreRing[]; active: string; onPick: (id: string) => void; embedded?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const activeRef = useRef(active)
  activeRef.current = active
  const current = rings.find((ring) => ring.id === active) ?? rings[0]

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: false })
    if (!gl) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const lite = document.documentElement.dataset.lite === '1' || (navigator.hardwareConcurrency || 8) <= 4
    const vs = gl.createShader(gl.VERTEX_SHADER)
    const fs = gl.createShader(gl.FRAGMENT_SHADER)
    const program = gl.createProgram()
    if (!vs || !fs || !program) return
    gl.shaderSource(vs, VERT)
    gl.shaderSource(fs, FRAG)
    gl.compileShader(vs)
    gl.compileShader(fs)
    gl.attachShader(program, vs)
    gl.attachShader(program, fs)
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return
    const loc = gl.getAttribLocation(program, 'aPos')
    const mvpLoc = gl.getUniformLocation(program, 'uMvp')
    const colorLoc = gl.getUniformLocation(program, 'uColor')
    const sizeLoc = gl.getUniformLocation(program, 'uSize')
    const globe = sphereLines(lite ? 6 : 9, lite ? 10 : 16)
    const loop = ring(lite ? 64 : 96, 1.15)
    const dust = particles(lite ? 80 : 220)
    const globeBuf = gl.createBuffer()
    const ringBuf = gl.createBuffer()
    const dustBuf = gl.createBuffer()
    const upload = (buffer: WebGLBuffer | null, data: Float32Array) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
    }
    upload(globeBuf, globe)
    upload(ringBuf, loop)
    upload(dustBuf, dust)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE)
    let frame = 0
    let running = true
    const draw = (time: number) => {
      if (!running) return
      const width = canvas.clientWidth
      const height = canvas.clientHeight
      const ratio = Math.min(lite ? 1 : 1.25, window.devicePixelRatio || 1)
      const w = Math.max(1, Math.floor(width * ratio))
      const h = Math.max(1, Math.floor(height * ratio))
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
      }
      gl.viewport(0, 0, w, h)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.useProgram(program)
      gl.enableVertexAttribArray(loc)
      const spin = reduce ? 0.4 : time * 0.00035
      const proj = perspective(w / h)
      const view = mul(translateZ(-3.15), mul(rotX(0.45), rotY(spin)))
      const paint = (buffer: WebGLBuffer | null, count: number, mode: number, color: number[], size: number, model: Float32Array) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
        gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0)
        gl.uniformMatrix4fv(mvpLoc, false, mul(proj, mul(view, model)))
        gl.uniform4fv(colorLoc, color)
        gl.uniform1f(sizeLoc, size)
        gl.drawArrays(mode, 0, count)
      }
      paint(dustBuf, dust.length / 3, gl.POINTS, [0.45, 0.75, 1, 0.5], lite ? 1.4 : 1.8, ident())
      paint(globeBuf, globe.length / 3, gl.LINES, [0.35, 0.92, 1, 0.62], 1, ident())
      const flats = lite ? [0.62, 0.92] : [0.55, 0.78, 1.02]
      const flatColors = [[0.62, 0.28, 1, 0.38], [0.2, 0.9, 1, 0.55], [0.89, 0.7, 0.32, 0.7]]
      flats.forEach((size, index) => {
        const spinFlat = reduce ? 0.2 : time * (0.00012 + index * 0.00005) * (index % 2 ? -1 : 1)
        paint(ringBuf, loop.length / 3, gl.LINES, flatColors[index] ?? flatColors[0], 1, mul(rotY(spinFlat), scale(size)))
      })
      const tilts = [0.35, 1.05, 1.7]
      rings.forEach((ringItem, index) => {
        const on = ringItem.id === activeRef.current
        const tilt = mul(rotX(tilts[index] ?? 0.4), rotY(reduce ? 0 : time * (0.00018 + index * 0.00012) * (index % 2 ? -1 : 1)))
        const color = on ? [0.96, 0.74, 0.32, 0.95] : [0.22, 0.86, 1, 0.4]
        paint(ringBuf, loop.length / 3, gl.LINES, color, 1, mul(tilt, scale(1.18)))
      })
      if (!reduce) frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => {
      running = false
      cancelAnimationFrame(frame)
    }
  }, [rings.length])

  const readout = current && typeof current.count === 'number' ? '' : current?.value ?? ''
  return (
    <div className={embedded ? 'holo-core embedded' : 'holo-core'}>
      <div className="core-visual">
        <div className="css-ring r1" />
        <div className="css-ring r2" />
        <div className="css-ring r3" />
        <canvas ref={canvasRef} aria-hidden="true" />
        <div className="core-center">
          <strong className={readout.length > 4 ? 'compact' : ''}>{current && typeof current.count === 'number' ? <Count value={current.count} /> : current?.value}</strong>
          <span>{current?.label}</span>
        </div>
      </div>
      {embedded ? null : (
        <div className="ring-hits">
          {rings.map((ring) => (
            <button key={ring.id} type="button" className={ring.id === active ? 'on' : ''} onClick={() => onPick(ring.id)}>
              <span>{ring.label}</span>
              <strong>{ring.value}</strong>
              <small>{ring.detail}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
