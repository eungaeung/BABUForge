import { premultiply, unpremultiply, type RgbaImage } from './image-filters'

/**
 * Picture warps of the paint editor. Every position and length in a spec is a fraction (points of
 * the width / height, radii and waves of the shorter side), so a spec looks the same on a small
 * preview and on the full picture.
 */

export type WarpPoint = [x: number, y: number]

export type WarpSpec =
  /** A grid of cols × rows cells; (cols + 1) × (rows + 1) points, row by row. */
  | { kind: 'mesh'; cols: number; rows: number; points: WarpPoint[] }
  /** The four corners: top left, top right, bottom right, bottom left. */
  | { kind: 'perspective'; points: WarpPoint[] }
  /** Fisheye: amount 100 bulges, −100 pinches. */
  | { kind: 'lens'; cx: number; cy: number; radius: number; amount: number }
  | { kind: 'swirl'; cx: number; cy: number; radius: number; angle: number }
  /** `dir` 0: rows slide sideways, 1: columns slide up and down, 2: both. */
  | { kind: 'wave'; amp: number; length: number; phase: number; dir: number }

export type WarpKind = WarpSpec['kind']

export const WARPS: { kind: WarpKind; label: string; hint: string }[] = [
  { kind: 'mesh', label: '그물망', hint: '그림 위의 점을 끌어 모양을 바꿉니다.' },
  { kind: 'perspective', label: '원근', hint: '네 모서리를 끌어 기울입니다.' },
  { kind: 'lens', label: '어안렌즈', hint: '가운데 점을 끌어 위치를 옮깁니다. 세기가 −면 오목해집니다.' },
  { kind: 'swirl', label: '소용돌이', hint: '가운데 점을 끌어 위치를 옮깁니다.' },
  { kind: 'wave', label: '물결', hint: '가로·세로로 물결치게 합니다.' }
]

/** Evenly spaced mesh points (nothing moved yet). */
export function meshGrid(cols: number, rows: number): WarpPoint[] {
  const out: WarpPoint[] = []
  for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) out.push([c / cols, r / rows])
  return out
}

export function defaultWarp(kind: WarpKind): WarpSpec {
  switch (kind) {
    case 'mesh':
      return { kind, cols: 3, rows: 3, points: meshGrid(3, 3) }
    case 'perspective':
      return { kind, points: [[0, 0], [1, 0], [1, 1], [0, 1]] }
    case 'lens':
      return { kind, cx: 0.5, cy: 0.5, radius: 0.5, amount: 50 }
    case 'swirl':
      return { kind, cx: 0.5, cy: 0.5, radius: 0.5, angle: 90 }
    case 'wave':
      return { kind, amp: 0.02, length: 0.2, phase: 0, dir: 0 }
  }
}

/** Smooth curve through four neighbouring values, between the middle two (Catmull-Rom). */
function curve(a: number, b: number, c: number, d: number, t: number): number {
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))
}

/** Where the mesh moves the point (u, v) of the picture, as a fraction of its size. */
export function meshPoint(spec: Extract<WarpSpec, { kind: 'mesh' }>, u: number, v: number): WarpPoint {
  const { cols, rows, points } = spec
  const cell = (t: number, n: number): [number, number] => {
    const i = Math.max(0, Math.min(n - 1, Math.floor(t * n)))
    return [i, t * n - i]
  }
  const [ci, cu] = cell(u, cols)
  const [ri, rv] = cell(v, rows)
  const out: WarpPoint = [0, 0]
  for (const axis of [0, 1] as const) {
    const at = (c: number, r: number): number => points[r * (cols + 1) + c]![axis]
    // Beyond the border the grid goes on in a straight line.
    const column = (c: number, r: number): number => (c < 0 ? 2 * at(0, r) - at(1, r) : c > cols ? 2 * at(cols, r) - at(cols - 1, r) : at(c, r))
    const row = (r: number): number => curve(column(ci - 1, r), column(ci, r), column(ci + 1, r), column(ci + 2, r), cu)
    const line = (r: number): number => (r < 0 ? 2 * row(0) - row(1) : r > rows ? 2 * row(rows) - row(rows - 1) : row(r))
    out[axis] = curve(line(ri - 1), line(ri), line(ri + 1), line(ri + 2), rv)
  }
  return out
}

/** Reads premultiplied pixels at a fractional position (pixel centres at .5); edges repeat. */
function sampler(src: Uint8ClampedArray, w: number, h: number, out: Uint8ClampedArray): (x: number, y: number, o: number) => void {
  return (x, y, o) => {
    const sx = Math.max(0, Math.min(w - 1, x - 0.5))
    const sy = Math.max(0, Math.min(h - 1, y - 0.5))
    const x0 = Math.floor(sx)
    const y0 = Math.floor(sy)
    const fx = sx - x0
    const fy = sy - y0
    const a = (y0 * w + x0) * 4
    const b = x0 + 1 < w ? a + 4 : a
    const down = y0 + 1 < h ? w * 4 : 0
    for (let c = 0; c < 4; c++) {
      const top = src[a + c]! + (src[b + c]! - src[a + c]!) * fx
      const low = src[a + down + c]! + (src[b + down + c]! - src[a + down + c]!) * fx
      out[o + c] = top + (low - top) * fy
    }
  }
}

/** Corners of a triangle: position in the result and in the source, in pixels. */
interface Corner {
  x: number
  y: number
  u: number
  v: number
}

function fillTriangle(w: number, h: number, a: Corner, b: Corner, c: Corner, put: (x: number, y: number, o: number) => void): void {
  const area = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)
  if (Math.abs(area) < 1e-9) return
  const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x) - 0.5))
  const x1 = Math.min(w - 1, Math.ceil(Math.max(a.x, b.x, c.x) - 0.5))
  const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y) - 0.5))
  const y1 = Math.min(h - 1, Math.ceil(Math.max(a.y, b.y, c.y) - 0.5))
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const px = x + 0.5
      const py = y + 0.5
      const wb = ((px - a.x) * (c.y - a.y) - (c.x - a.x) * (py - a.y)) / area
      const wc = ((b.x - a.x) * (py - a.y) - (px - a.x) * (b.y - a.y)) / area
      // Shared edges belong to both triangles, so no gap shows between them.
      if (wb < -1e-6 || wc < -1e-6 || wb + wc > 1 + 1e-6) continue
      put(a.u + (b.u - a.u) * wb + (c.u - a.u) * wc, a.v + (b.v - a.v) * wb + (c.v - a.v) * wc, (y * w + x) * 4)
    }
  }
}

/** The 3×3 matrix (row by row) that takes the unit square's corners to the four points. */
function squareTo([p0, p1, p2, p3]: WarpPoint[]): number[] | null {
  const [x0, y0] = p0!
  const [x1, y1] = p1!
  const [x2, y2] = p2!
  const [x3, y3] = p3!
  const dx1 = x1 - x2
  const dx2 = x3 - x2
  const sx = x0 - x1 + x2 - x3
  const dy1 = y1 - y2
  const dy2 = y3 - y2
  const sy = y0 - y1 + y2 - y3
  const den = dx1 * dy2 - dx2 * dy1
  if (Math.abs(den) < 1e-9) return null
  const g = (sx * dy2 - dx2 * sy) / den
  const i = (dx1 * sy - sx * dy1) / den
  return [x1 - x0 + g * x1, x3 - x0 + i * x3, x0, y1 - y0 + g * y1, y3 - y0 + i * y3, y0, g, i, 1]
}

/** Inverse up to a factor, which is all a projective mapping needs. */
function adjugate(m: number[]): number[] {
  const [a, b, c, d, e, f, g, h, i] = m as [number, number, number, number, number, number, number, number, number]
  return [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d]
}

export function applyWarp(img: RgbaImage, spec: WarpSpec): Uint8ClampedArray {
  const { width: w, height: h } = img
  const out = new Uint8ClampedArray(img.data.length)
  const put = sampler(premultiply(img.data), w, h, out)
  const side = Math.min(w, h)

  if (spec.kind === 'mesh') {
    // Each cell is drawn as small flat pieces that follow the smooth surface.
    const pieces = (cells: number, size: number): number => cells * Math.max(2, Math.min(24, Math.ceil(size / cells / 8)))
    const nx = pieces(spec.cols, w)
    const ny = pieces(spec.rows, h)
    const corner = (i: number, j: number): Corner => {
      const [x, y] = meshPoint(spec, i / nx, j / ny)
      return { x: x * w, y: y * h, u: (i / nx) * w, v: (j / ny) * h }
    }
    let above = Array.from({ length: nx + 1 }, (_, i) => corner(i, 0))
    for (let j = 1; j <= ny; j++) {
      const below = Array.from({ length: nx + 1 }, (_, i) => corner(i, j))
      for (let i = 0; i < nx; i++) {
        fillTriangle(w, h, above[i]!, above[i + 1]!, below[i + 1]!, put)
        fillTriangle(w, h, above[i]!, below[i + 1]!, below[i]!, put)
      }
      above = below
    }
    return unpremultiply(out)
  }

  if (spec.kind === 'perspective') {
    const m = squareTo(spec.points)
    if (!m) return new Uint8ClampedArray(img.data)
    const inv = adjugate(m)
    // The sign that points inside the shape have.
    const mid = [0, 1].map((k) => spec.points.reduce((n, p) => n + p[k as 0 | 1], 0) / 4) as WarpPoint
    const sign = Math.sign(inv[6]! * mid[0] + inv[7]! * mid[1] + inv[8]!) || 1
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const X = (x + 0.5) / w
        const Y = (y + 0.5) / h
        const d = inv[6]! * X + inv[7]! * Y + inv[8]!
        if (d * sign <= 0) continue
        const u = (inv[0]! * X + inv[1]! * Y + inv[2]!) / d
        const v = (inv[3]! * X + inv[4]! * Y + inv[5]!) / d
        if (u < 0 || u > 1 || v < 0 || v > 1) continue
        put(u * w, v * h, (y * w + x) * 4)
      }
    }
    return unpremultiply(out)
  }

  if (spec.kind === 'wave') {
    const amp = spec.amp * side
    const turn = (Math.PI * 2) / Math.max(1, spec.length * side)
    const phase = (spec.phase * Math.PI) / 180
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = spec.dir !== 1 ? Math.sin(y * turn + phase) * amp : 0
        const dy = spec.dir !== 0 ? Math.sin(x * turn + phase) * amp : 0
        put(x + 0.5 + dx, y + 0.5 + dy, (y * w + x) * 4)
      }
    }
    return unpremultiply(out)
  }

  const cx = spec.cx * w
  const cy = spec.cy * h
  const radius = Math.max(1, spec.radius * side)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x + 0.5 - cx
      const dy = y + 0.5 - cy
      const t = Math.hypot(dx, dy) / radius
      const o = (y * w + x) * 4
      if (t >= 1 || t === 0) {
        put(x + 0.5, y + 0.5, o)
      } else if (spec.kind === 'lens') {
        // Bulging reads nearer to the middle, pinching further out; the rim stays where it is.
        const power = spec.amount >= 0 ? 1 + (spec.amount / 100) * 1.2 : 1 / (1 + (-spec.amount / 100) * 1.2)
        const s = Math.pow(t, power - 1)
        put(cx + dx * s, cy + dy * s, o)
      } else {
        const a = -((spec.angle * Math.PI) / 180) * (1 - t) * (1 - t)
        put(cx + dx * Math.cos(a) - dy * Math.sin(a), cy + dx * Math.sin(a) + dy * Math.cos(a), o)
      }
    }
  }
  return unpremultiply(out)
}
