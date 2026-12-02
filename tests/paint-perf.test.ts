import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { floodMask, type Pixels } from '@shared/flood-fill'
import { createCore } from '@core/core'

/** A w×h picture: `paint(x, y)` gives the RGBA of each pixel. */
function picture(w: number, h: number, paint: (x: number, y: number) => [number, number, number, number]): Pixels {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(paint(x, y), (y * w + x) * 4)
  return { width: w, height: h, data }
}

describe('fill tool', () => {
  // 10×10 white with a black vertical wall at x = 5.
  const img = picture(10, 10, (x) => (x === 5 ? [0, 0, 0, 255] : [255, 255, 255, 255]))
  const count = (m: Uint8Array): number => m.reduce((n, v) => n + v, 0)

  it('fills the connected area and stops at a wall, growing one pixel under the edge', () => {
    const mask = floodMask(img, 1, 1, 10)
    // Left side is 5 columns × 10 rows; grown by one pixel into the wall column.
    expect(count(mask)).toBe(60)
    expect(mask[9]).toBe(0)
  })

  it('crosses the wall when the tolerance allows it', () => {
    expect(count(floodMask(img, 1, 1, 255))).toBe(100)
  })

  it('does nothing outside the picture', () => {
    expect(count(floodMask(img, -1, 3, 10))).toBe(0)
  })
})

describe('library lookups', () => {
  it('finds many files in one query, ignoring path case', () => {
    const dir = mkdtempSync(join(tmpdir(), 'babu-paths-'))
    const core = createCore({ version: 't', dataDir: dir, picturesDir: dir, cipher: { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() } })
    try {
      const a = join(dir, 'Main', 'A.png')
      core.db.prepare("INSERT INTO images (path, source, created_at, width, height, favorite) VALUES (?, 'basic', 0, 1, 1, 0)").run(a)
      const found = core.images.byPaths([join(dir, 'main', 'a.PNG'), join(dir, 'missing.png')])
      expect(found.size).toBe(1)
      expect([...found.values()][0]!.path).toBe(a)
      // The case-insensitive index is used for single lookups too.
      const plan = core.db.prepare('EXPLAIN QUERY PLAN SELECT id FROM images WHERE lower(path) = lower(?)').all('x') as { detail: string }[]
      expect(plan.map((p) => p.detail).join(' ')).toContain('images_path_lower')
    } finally {
      core.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
