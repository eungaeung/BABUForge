import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { encodeImage } from '@core/image-io'
import { hasStealthData, STEALTH_SIGNATURES } from '@shared/stealth-meta'
import { applyFilter, defaultFilterParams, FILTERS, type RgbaImage } from '@shared/image-filters'
import { applyWarp, defaultWarp, meshGrid, meshPoint, WARPS } from '@shared/image-warp'
import { boundsOf, traceMask, type Point } from '@shared/selection-trace'
import { runProgress, runStart } from '@shared/tab-progress'
import type { QueueJob } from '@shared/api'

function picture(w: number, h: number, paint: (x: number, y: number) => number[]): RgbaImage {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(paint(x, y), (y * w + x) * 4)
  return { width: w, height: h, data }
}
const at = (img: RgbaImage, data: Uint8ClampedArray, x: number, y: number): number[] => [...data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)]
/** Colors that change smoothly, so a misplaced pixel shows up as a large difference. */
const smooth = picture(64, 48, (x, y) => [x * 4, y * 5, 128, 255])
const maxDiff = (a: Uint8ClampedArray, b: Uint8ClampedArray): number => a.reduce((n, v, i) => Math.max(n, Math.abs(v - b[i]!)), 0)

describe('selection outlines', () => {
  /** Even-odd test of a pixel's centre against all loops. */
  const inside = (loops: Point[][], px: number, py: number): boolean => {
    let hit = false
    for (const loop of loops) {
      loop.forEach((a, i) => {
        const b = loop[(i + 1) % loop.length]!
        if (a.y > py !== b.y > py && px < a.x + ((py - a.y) / (b.y - a.y)) * (b.x - a.x)) hit = !hit
      })
    }
    return hit
  }

  it('gives the mask back, with holes, corners that touch and shapes at the border', () => {
    const rows = ['1100110', '1100110', '0011000', '0111110', '0100010', '0101010', '1100011']
    const w = 7
    const h = rows.length
    const mask = Uint8Array.from(rows.join(''), Number)
    const loops = traceMask(mask, w, h)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) expect(inside(loops, x + 0.5, y + 0.5), `${x},${y}`).toBe(mask[y * w + x] === 1)
  })

  it('keeps only the corners, and finds the box around them', () => {
    const loops = traceMask(Uint8Array.from([0, 0, 0, 0, 0, 1, 1, 0, 0, 1, 1, 0]), 4, 3)
    expect(loops).toEqual([
      [
        { x: 1, y: 1 },
        { x: 3, y: 1 },
        { x: 3, y: 3 },
        { x: 1, y: 3 }
      ]
    ])
    expect(boundsOf(loops, 4, 3)).toEqual({ x: 1, y: 1, w: 2, h: 2 })
    expect(traceMask(new Uint8Array(12), 4, 3)).toEqual([])
    expect(boundsOf([[{ x: 9, y: 9 }, { x: 12, y: 9 }, { x: 12, y: 12 }]], 4, 3)).toBeNull()
  })
})

describe('filters', () => {
  it('all return a full picture, and a preview-sized one, without touching the input', () => {
    const before = new Uint8ClampedArray(smooth.data)
    for (const f of FILTERS) {
      const out = applyFilter(smooth, f.id, defaultFilterParams(f.id))
      expect(out.length, f.id).toBe(smooth.data.length)
      expect(maxDiff(out, smooth.data), f.id).toBeGreaterThan(0)
      expect(out[3], f.id).toBe(255)
      expect(applyFilter(smooth, f.id, defaultFilterParams(f.id), 0.25).length, f.id).toBe(smooth.data.length)
    }
    expect(smooth.data).toEqual(before)
  })

  it('do what their names say', () => {
    const one = (rgba: number[], id: Parameters<typeof applyFilter>[1], params = {}): number[] => [...applyFilter(picture(1, 1, () => rgba), id, params)]
    expect(one([200, 100, 50, 255], 'invert')).toEqual([55, 155, 205, 255])
    expect(one([200, 100, 50, 255], 'invert', { amount: 0 })).toEqual([200, 100, 50, 255])
    const gray = one([200, 100, 50, 255], 'gray')
    expect(new Set(gray.slice(0, 3)).size).toBe(1)
    expect(one([200, 200, 200, 255], 'threshold', { level: 128 })).toEqual([255, 255, 255, 255])
    const warm = one([100, 100, 100, 255], 'temperature', { amount: 100 })
    expect(warm[0]).toBeGreaterThan(warm[2]!)
  })

  it('blur keeps a flat picture flat and the hidden colors of transparent pixels out', () => {
    const flat = picture(20, 20, () => [90, 120, 30, 255])
    expect(maxDiff(applyFilter(flat, 'blur', { radius: 5 }), flat.data)).toBeLessThanOrEqual(1)
    // Left half opaque blue, right half transparent with a hidden red.
    const half = picture(20, 20, (x) => (x < 10 ? [0, 0, 255, 255] : [255, 0, 0, 0]))
    for (const id of ['blur', 'motion', 'pixelate'] as const) {
      const out = applyFilter(half, id, { radius: 3, length: 8, size: 7 })
      for (let i = 0; i < out.length; i += 4) if (out[i + 3]! > 8) expect(out[i], id).toBeLessThanOrEqual(20)
    }
  })
})

describe('warps', () => {
  it('leave the picture as it is when nothing is moved', () => {
    const still = [
      defaultWarp('mesh'),
      { kind: 'mesh', cols: 5, rows: 2, points: meshGrid(5, 2) } as const,
      defaultWarp('perspective'),
      { ...defaultWarp('lens'), amount: 0 },
      { ...defaultWarp('swirl'), angle: 0 },
      { ...defaultWarp('wave'), amp: 0 }
    ]
    for (const spec of still) expect(maxDiff(applyWarp(smooth, spec as ReturnType<typeof defaultWarp>), smooth.data), spec.kind).toBeLessThanOrEqual(1)
    for (const w of WARPS.filter((x) => x.kind !== 'mesh' && x.kind !== 'perspective')) {
      expect(maxDiff(applyWarp(smooth, defaultWarp(w.kind)), smooth.data), w.kind).toBeGreaterThan(2)
    }
  })

  it('mesh: passes through its points and leaves no gaps', () => {
    const points = meshGrid(3, 3)
    points[5] = [0.45, 0.4] // was (1/3, 1/3)
    const spec = { kind: 'mesh' as const, cols: 3, rows: 3, points }
    expect(meshPoint(spec, 1 / 3, 1 / 3)[0]).toBeCloseTo(0.45)
    expect(meshPoint(spec, 1 / 3, 1 / 3)[1]).toBeCloseTo(0.4)
    const out = applyWarp(smooth, spec)
    for (let i = 3; i < out.length; i += 4) expect(out[i]).toBe(255)
    // The color that was at (1/3, 1/3) is now at (0.45, 0.4).
    const moved = at(smooth, out, Math.floor(0.45 * 64), Math.floor(0.4 * 48))
    expect(Math.abs(moved[0]! - (64 / 3) * 4)).toBeLessThan(12)
    expect(Math.abs(moved[1]! - (48 / 3) * 5)).toBeLessThan(12)
  })

  it('perspective: fits the picture into the four corners, transparent outside', () => {
    const out = applyWarp(smooth, { kind: 'perspective', points: [[0.25, 0], [0.75, 0], [1, 1], [0, 1]] })
    expect(at(smooth, out, 2, 2)[3]).toBe(0)
    expect(at(smooth, out, 61, 2)[3]).toBe(0)
    expect(at(smooth, out, 32, 2)[3]).toBe(255)
    // The middle column stays in the middle.
    expect(Math.abs(at(smooth, out, 32, 24)[0]! - 128)).toBeLessThan(8)
  })

  it('lens: bulges in the middle, keeps everything outside its circle', () => {
    const spec = { kind: 'lens' as const, cx: 0.5, cy: 0.5, radius: 0.4, amount: 80 }
    const out = applyWarp(smooth, spec)
    expect(at(smooth, out, 2, 2)).toEqual(at(smooth, smooth.data, 2, 2))
    // Right of the middle the bulge shows something nearer to the middle; a pinch, further out.
    const x = 40
    expect(at(smooth, out, x, 24)[0]).toBeLessThan(x * 4 - 4)
    expect(at(smooth, applyWarp(smooth, { ...spec, amount: -80 }), x, 24)[0]).toBeGreaterThan(x * 4 + 4)
  })

  it('never shows the hidden colors of transparent pixels', () => {
    const half = picture(32, 32, (x) => (x < 16 ? [0, 0, 255, 255] : [255, 0, 0, 0]))
    const out = applyWarp(half, { kind: 'swirl', cx: 0.5, cy: 0.5, radius: 0.5, angle: 120 })
    for (let i = 0; i < out.length; i += 4) if (out[i + 3]! > 8) expect(out[i]).toBeLessThanOrEqual(20)
  })
})

describe('hidden metadata', () => {
  it('is wiped only when metadata is not kept', async () => {
    const w = 40
    const h = 30
    const raw = Buffer.alloc(w * h * 4, 200)
    const bits = [...STEALTH_SIGNATURES[0]!].flatMap((c) => Array.from({ length: 8 }, (_, b) => (c.charCodeAt(0) >> (7 - b)) & 1))
    for (let i = 0; i < w * h; i++) raw[i * 4 + 3] = 254 + (i % 2)
    bits.forEach((bit, n) => (raw[((n % h) * w + Math.floor(n / h)) * 4 + 3] = 254 + bit))
    const png = await sharp(raw, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer()
    const hidden = async (b: Buffer): Promise<boolean> => hasStealthData(await sharp(b).ensureAlpha().raw().toBuffer(), w, h)
    expect(await hidden(png)).toBe(true)
    for (const format of ['png', 'webp'] as const) {
      expect(await hidden(await encodeImage(png, { format, quality: 100, keepMeta: true }, {})), format).toBe(true)
      const out = await encodeImage(png, { format, quality: 100, keepMeta: false }, {})
      expect(await hidden(out), format).toBe(false)
      expect((await sharp(out).stats()).isOpaque, format).toBe(true)
    }
  })
})

describe('tab progress', () => {
  const job = (id: number, status: QueueJob['status'], done: number, total: number, sceneId?: number): QueueJob => ({
    id,
    label: '',
    source: sceneId === undefined ? 'basic' : 'scene',
    total,
    done,
    status,
    ...(sceneId !== undefined ? { sceneId } : {})
  })

  it('counts the whole run and forgets it when the queue is idle', () => {
    expect(runStart([job(1, 'done', 4, 4)], null)).toBeNull()
    let jobs = [job(1, 'done', 4, 4), job(2, 'running', 1, 3, 7), job(3, 'pending', 0, 3, 8)]
    const start = runStart(jobs, null)
    expect(start).toBe(2)
    expect(runProgress(jobs, start, true)).toEqual({ done: 1, total: 6 })
    expect(runProgress(jobs, start, false)).toBeNull()
    // A finished scene still counts; a failed one only with what it made.
    jobs = [job(2, 'done', 3, 3, 7), job(3, 'failed', 1, 3, 8), job(4, 'pending', 0, 2, 9)]
    expect(runProgress(jobs, runStart(jobs, start), true)).toEqual({ done: 4, total: 6 })
    expect(runStart([job(2, 'done', 3, 3, 7)], start)).toBeNull()
  })
})
