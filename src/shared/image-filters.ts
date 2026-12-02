/**
 * Picture filters of the paint editor. They work on plain RGBA pixels (straight alpha, as in a
 * canvas ImageData) and return new pixels. Lengths are in pixels of the full picture; `scale` is
 * the size of the given pixels compared to it, so a small preview looks like the final result.
 */

export interface RgbaImage {
  data: Uint8ClampedArray
  width: number
  height: number
}

export interface FilterParam {
  key: string
  label: string
  min: number
  max: number
  def: number
  unit?: string
}

export type FilterId =
  | 'gray'
  | 'sepia'
  | 'invert'
  | 'temperature'
  | 'posterize'
  | 'threshold'
  | 'sharpen'
  | 'blur'
  | 'motion'
  | 'glow'
  | 'noise'
  | 'vignette'
  | 'aberration'
  | 'pixelate'
  | 'halftone'
  | 'scanline'
  | 'edge'
  | 'emboss'

export type FilterParams = Record<string, number>

const AMOUNT: FilterParam = { key: 'amount', label: '세기', min: 0, max: 100, def: 100, unit: '%' }

export const FILTERS: { id: FilterId; label: string; group: string; params: FilterParam[] }[] = [
  { id: 'gray', group: '색', label: '흑백', params: [AMOUNT] },
  { id: 'sepia', group: '색', label: '세피아', params: [AMOUNT] },
  { id: 'invert', group: '색', label: '색 반전', params: [AMOUNT] },
  { id: 'temperature', group: '색', label: '색온도', params: [{ key: 'amount', label: '차갑게 ↔ 따뜻하게', min: -100, max: 100, def: 30 }] },
  { id: 'posterize', group: '색', label: '포스터', params: [{ key: 'levels', label: '색 단계', min: 2, max: 16, def: 5 }] },
  { id: 'threshold', group: '색', label: '흑백 2색', params: [{ key: 'level', label: '기준 밝기', min: 1, max: 254, def: 128 }] },
  {
    id: 'sharpen',
    group: '선명도',
    label: '선명하게',
    params: [
      { key: 'amount', label: '세기', min: 0, max: 300, def: 80, unit: '%' },
      { key: 'radius', label: '반경', min: 1, max: 20, def: 2, unit: 'px' }
    ]
  },
  { id: 'blur', group: '선명도', label: '흐리게', params: [{ key: 'radius', label: '반경', min: 1, max: 60, def: 6, unit: 'px' }] },
  {
    id: 'motion',
    group: '선명도',
    label: '모션 블러',
    params: [
      { key: 'length', label: '길이', min: 2, max: 200, def: 30, unit: 'px' },
      { key: 'angle', label: '방향', min: -90, max: 90, def: 0, unit: '°' }
    ]
  },
  {
    id: 'glow',
    group: '효과',
    label: '뽀샤시',
    params: [
      { key: 'amount', label: '세기', min: 0, max: 100, def: 50, unit: '%' },
      { key: 'radius', label: '번짐', min: 1, max: 80, def: 16, unit: 'px' }
    ]
  },
  { id: 'noise', group: '효과', label: '필름 노이즈', params: [{ key: 'amount', label: '세기', min: 1, max: 100, def: 20, unit: '%' }] },
  {
    id: 'vignette',
    group: '효과',
    label: '비네트',
    params: [
      { key: 'amount', label: '어둡게', min: 0, max: 100, def: 60, unit: '%' },
      { key: 'size', label: '밝은 범위', min: 0, max: 100, def: 40, unit: '%' }
    ]
  },
  { id: 'aberration', group: '효과', label: '색수차', params: [{ key: 'shift', label: '어긋남', min: 1, max: 40, def: 4, unit: 'px' }] },
  {
    id: 'scanline',
    group: '효과',
    label: '주사선',
    params: [
      { key: 'amount', label: '세기', min: 0, max: 100, def: 35, unit: '%' },
      { key: 'gap', label: '간격', min: 2, max: 40, def: 4, unit: 'px' }
    ]
  },
  { id: 'pixelate', group: '변환', label: '픽셀화', params: [{ key: 'size', label: '칸 크기', min: 2, max: 100, def: 10, unit: 'px' }] },
  { id: 'halftone', group: '변환', label: '망점', params: [{ key: 'size', label: '망점 간격', min: 4, max: 60, def: 10, unit: 'px' }] },
  { id: 'edge', group: '변환', label: '선 따기', params: [{ key: 'amount', label: '진하기', min: 10, max: 400, def: 120, unit: '%' }] },
  { id: 'emboss', group: '변환', label: '엠보스', params: [{ key: 'amount', label: '세기', min: 10, max: 400, def: 100, unit: '%' }] }
]

export function defaultFilterParams(id: FilterId): FilterParams {
  return Object.fromEntries(FILTERS.find((f) => f.id === id)!.params.map((p) => [p.key, p.def]))
}

const luma = (r: number, g: number, b: number): number => 0.299 * r + 0.587 * g + 0.114 * b

/** Changes the color of each pixel; alpha stays. `fn` writes into the array it is given. */
function perPixel(img: RgbaImage, fn: (rgb: Float64Array, x: number, y: number) => void): Uint8ClampedArray {
  const { data, width, height } = img
  const out = new Uint8ClampedArray(data.length)
  const rgb = new Float64Array(3)
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      rgb[0] = data[i]!
      rgb[1] = data[i + 1]!
      rgb[2] = data[i + 2]!
      fn(rgb, x, y)
      out[i] = rgb[0]
      out[i + 1] = rgb[1]
      out[i + 2] = rgb[2]
      out[i + 3] = data[i + 3]!
    }
  }
  return out
}

/** Color × alpha, so the hidden colors of transparent pixels never bleed into their neighbours. */
export function premultiply(data: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(data.length)
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3]! / 255
    out[i] = data[i]! * a
    out[i + 1] = data[i + 1]! * a
    out[i + 2] = data[i + 2]! * a
    out[i + 3] = data[i + 3]!
  }
  return out
}

/** Back to straight alpha, in place. */
export function unpremultiply(data: Uint8ClampedArray): Uint8ClampedArray {
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3]!
    if (a === 0 || a === 255) continue
    data[i] = (data[i]! * 255) / a
    data[i + 1] = (data[i + 1]! * 255) / a
    data[i + 2] = (data[i + 2]! * 255) / a
  }
  return data
}

/** One box blur pass along rows (step 4) or columns (step 4 × width); edges repeat. */
function boxPass(src: Uint8ClampedArray, dst: Uint8ClampedArray, lines: number, length: number, lineStep: number, step: number, r: number): void {
  const size = r * 2 + 1
  for (let line = 0; line < lines; line++) {
    for (let c = 0; c < 4; c++) {
      const base = line * lineStep + c
      const first = src[base]!
      const last = src[base + (length - 1) * step]!
      let sum = first * r
      for (let k = 0; k <= r; k++) sum += k < length ? src[base + k * step]! : last
      for (let k = 0; k < length; k++) {
        dst[base + k * step] = sum / size
        const add = k + r + 1
        const drop = k - r
        sum += (add < length ? src[base + add * step]! : last) - (drop >= 0 ? src[base + drop * step]! : first)
      }
    }
  }
}

/** Close to a gaussian blur (three box passes) of premultiplied pixels. */
function blurred(pre: Uint8ClampedArray, w: number, h: number, sigma: number): Uint8ClampedArray {
  const a = new Uint8ClampedArray(pre)
  const ideal = Math.sqrt((12 * sigma * sigma) / 3 + 1)
  let low = Math.floor(ideal)
  if (low % 2 === 0) low--
  const lows = Math.round((12 * sigma * sigma - 3 * low * low - 12 * low - 9) / (-4 * low - 4))
  const scratch = new Uint8ClampedArray(pre.length)
  for (let pass = 0; pass < 3; pass++) {
    const r = ((pass < lows ? low : low + 2) - 1) / 2
    if (r < 1) continue
    boxPass(a, scratch, h, w, w * 4, 4, r)
    boxPass(scratch, a, w, h, 4, w * 4, r)
  }
  return a
}

/** Brightness of each pixel as seen on white paper. */
function lumaMap(img: RgbaImage): Float32Array {
  const { data, width, height } = img
  const out = new Float32Array(width * height)
  for (let i = 0; i < out.length; i++) {
    const a = data[i * 4 + 3]! / 255
    out[i] = luma(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!) * a + 255 * (1 - a)
  }
  return out
}

/** The same value for the same spot every time, −1…1. */
function grain(x: number, y: number): number {
  let n = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)
  n = Math.imul(n ^ (n >>> 13), 1274126177)
  return (((n ^ (n >>> 16)) >>> 0) / 4294967295) * 2 - 1
}

/** Average color of each block of `size` pixels, as straight RGBA. */
function eachBlock(img: RgbaImage, size: number, fn: (x0: number, y0: number, x1: number, y1: number, rgba: [number, number, number, number]) => void): void {
  const pre = premultiply(img.data)
  const { width: w, height: h } = img
  for (let by = 0; by * size < h; by++) {
    for (let bx = 0; bx * size < w; bx++) {
      const x0 = Math.round(bx * size)
      const y0 = Math.round(by * size)
      const x1 = Math.min(w, Math.round((bx + 1) * size))
      const y1 = Math.min(h, Math.round((by + 1) * size))
      const n = (x1 - x0) * (y1 - y0)
      if (n <= 0) continue
      const sum = [0, 0, 0, 0]
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) for (let c = 0; c < 4; c++) sum[c]! += pre[(y * w + x) * 4 + c]!
      const a = sum[3]! / n
      const k = a ? 255 / a / n : 0
      fn(x0, y0, x1, y1, [sum[0]! * k, sum[1]! * k, sum[2]! * k, a])
    }
  }
}

export function applyFilter(img: RgbaImage, id: FilterId, params: FilterParams, scale = 1): Uint8ClampedArray {
  const { data, width: w, height: h } = img
  const p = { ...defaultFilterParams(id), ...params }
  const k = (p.amount ?? 100) / 100
  /** A length in pixels of the given image. */
  const px = (key: string, least = 0): number => Math.max(least, p[key]! * scale)

  switch (id) {
    case 'gray':
      return perPixel(img, (c) => {
        const l = luma(c[0]!, c[1]!, c[2]!)
        for (let i = 0; i < 3; i++) c[i]! += (l - c[i]!) * k
      })
    case 'sepia':
      return perPixel(img, (c) => {
        const [r, g, b] = [c[0]!, c[1]!, c[2]!]
        c[0] = r + (0.393 * r + 0.769 * g + 0.189 * b - r) * k
        c[1] = g + (0.349 * r + 0.686 * g + 0.168 * b - g) * k
        c[2] = b + (0.272 * r + 0.534 * g + 0.131 * b - b) * k
      })
    case 'invert':
      return perPixel(img, (c) => {
        for (let i = 0; i < 3; i++) c[i]! += (255 - 2 * c[i]!) * k
      })
    case 'temperature':
      return perPixel(img, (c) => {
        c[0]! *= 1 + 0.3 * k
        c[1]! *= 1 + 0.05 * k
        c[2]! *= 1 - 0.3 * k
      })
    case 'posterize': {
      const steps = Math.max(1, Math.round(p.levels!) - 1)
      return perPixel(img, (c) => {
        for (let i = 0; i < 3; i++) c[i] = (Math.round((c[i]! / 255) * steps) / steps) * 255
      })
    }
    case 'threshold':
      return perPixel(img, (c) => {
        c.fill(luma(c[0]!, c[1]!, c[2]!) >= p.level! ? 255 : 0)
      })
    case 'noise':
      return perPixel(img, (c, x, y) => {
        // Grain is laid out on the full picture, so a preview shows a sample of the same grain.
        const n = grain(x / scale, y / scale) * k * 90
        for (let i = 0; i < 3; i++) c[i]! += n
      })
    case 'vignette': {
      const from = p.size! / 100
      return perPixel(img, (c, x, y) => {
        // 0 in the middle, 1 in the corners.
        const d = Math.hypot((x + 0.5) / w - 0.5, (y + 0.5) / h - 0.5) / Math.SQRT1_2
        const t = Math.max(0, Math.min(1, (d - from) / Math.max(0.01, 1 - from)))
        const dark = 1 - k * t * t * (3 - 2 * t)
        for (let i = 0; i < 3; i++) c[i]! *= dark
      })
    }
    case 'scanline': {
      const gap = px('gap', 2)
      return perPixel(img, (c, _x, y) => {
        if (y % gap < gap / 2) return
        for (let i = 0; i < 3; i++) c[i]! *= 1 - k
      })
    }
    case 'blur':
      return unpremultiply(blurred(premultiply(data), w, h, px('radius')))
    case 'sharpen': {
      const soft = unpremultiply(blurred(premultiply(data), w, h, px('radius', 0.6)))
      const out = new Uint8ClampedArray(data)
      for (let i = 0; i < out.length; i += 4) {
        if (!data[i + 3]) continue
        for (let c = 0; c < 3; c++) out[i + c] = data[i + c]! + (data[i + c]! - soft[i + c]!) * k
      }
      return out
    }
    case 'glow': {
      const soft = unpremultiply(blurred(premultiply(data), w, h, px('radius')))
      const out = new Uint8ClampedArray(data)
      for (let i = 0; i < out.length; i += 4) {
        // Screen blend with the soft copy.
        for (let c = 0; c < 3; c++) {
          const v = data[i + c]!
          out[i + c] = v + (255 - ((255 - v) * (255 - soft[i + c]!)) / 255 - v) * k
        }
      }
      return out
    }
    case 'motion': {
      const pre = premultiply(data)
      const out = new Uint8ClampedArray(data.length)
      const length = px('length', 1)
      const steps = Math.min(64, Math.max(2, Math.round(length)))
      const angle = (p.angle! * Math.PI) / 180
      const shifts = Array.from({ length: steps }, (_, i) => {
        const t = (i / (steps - 1) - 0.5) * length
        return [Math.round(Math.cos(angle) * t), Math.round(Math.sin(angle) * t)] as const
      })
      // Away from the border every sample is inside, so fixed offsets do (much faster).
      const offsets = Int32Array.from(shifts, ([dx, dy]) => (dy * w + dx) * 4)
      const mx = Math.max(...shifts.map(([dx]) => Math.abs(dx)))
      const my = Math.max(...shifts.map(([, dy]) => Math.abs(dy)))
      for (let y = 0, o = 0; y < h; y++) {
        const rowInside = y >= my && y < h - my
        for (let x = 0; x < w; x++, o += 4) {
          const isInside = rowInside && x >= mx && x < w - mx
          let r = 0
          let g = 0
          let b = 0
          let a = 0
          for (let n = 0; n < steps; n++) {
            const s = isInside
              ? o + offsets[n]!
              : (Math.max(0, Math.min(h - 1, y + shifts[n]![1])) * w + Math.max(0, Math.min(w - 1, x + shifts[n]![0]))) * 4
            r += pre[s]!
            g += pre[s + 1]!
            b += pre[s + 2]!
            a += pre[s + 3]!
          }
          out[o] = r / steps
          out[o + 1] = g / steps
          out[o + 2] = b / steps
          out[o + 3] = a / steps
        }
      }
      return unpremultiply(out)
    }
    case 'aberration': {
      const shift = Math.max(1, Math.round(px('shift')))
      const out = new Uint8ClampedArray(data)
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const o = (y * w + x) * 4
          const left = (y * w + Math.max(0, x - shift)) * 4
          const right = (y * w + Math.min(w - 1, x + shift)) * 4
          // Transparent neighbours have no color of their own to lend.
          if (data[left + 3]) out[o] = data[left]!
          if (data[right + 3]) out[o + 2] = data[right + 2]!
        }
      }
      return out
    }
    case 'pixelate': {
      const out = new Uint8ClampedArray(data.length)
      eachBlock(img, px('size', 1), (x0, y0, x1, y1, rgba) => {
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) out.set(rgba, (y * w + x) * 4)
      })
      return out
    }
    case 'halftone': {
      const out = new Uint8ClampedArray(data.length)
      eachBlock(img, px('size', 2), (x0, y0, x1, y1, [r, g, b, a]) => {
        const cx = (x0 + x1) / 2
        const cy = (y0 + y1) / 2
        const dark = 1 - luma(r, g, b) / 255
        // A fully dark cell is covered to its corners.
        const radius = Math.sqrt(dark) * Math.hypot(x1 - x0, y1 - y0) * 0.5
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            const o = (y * w + x) * 4
            // Soft edge, one pixel wide.
            const t = Math.max(0, Math.min(1, radius - Math.hypot(x + 0.5 - cx, y + 0.5 - cy) + 0.5))
            out[o] = 255 + (r - 255) * t
            out[o + 1] = 255 + (g - 255) * t
            out[o + 2] = 255 + (b - 255) * t
            out[o + 3] = a
          }
        }
      })
      return out
    }
    case 'edge':
    case 'emboss': {
      const l = lumaMap(img)
      const at = (x: number, y: number): number => l[Math.max(0, Math.min(h - 1, y)) * w + Math.max(0, Math.min(w - 1, x))]!
      return perPixel(img, (c, x, y) => {
        if (id === 'emboss') {
          c.fill(128 + (at(x + 1, y + 1) - at(x - 1, y - 1)) * k)
          return
        }
        const gx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1)
        const gy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1)
        c.fill(255 - Math.hypot(gx, gy) * k)
      })
    }
  }
}
