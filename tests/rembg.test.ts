import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { BackgroundRemover } from '@core/rembg'

// The model (176 MB) and a test picture are not in the repository. To run this, point
// BABU_REMBG_DIR at a folder holding isnetis.onnx and BABU_REMBG_IMAGE at a drawn character on a
// background. BABU_REMBG_OUT, if set, receives the result.
const DIR = process.env['BABU_REMBG_DIR'] ?? ''
const IMAGE = process.env['BABU_REMBG_IMAGE'] ?? ''
const ready = DIR !== '' && existsSync(join(DIR, 'isnetis.onnx')) && IMAGE !== '' && existsSync(IMAGE)

describe.skipIf(!ready)('background removal (needs the model)', () => {
  it('clears the background and keeps the figure, at the same size', async () => {
    const remover = new BackgroundRemover(DIR, () => {})
    const src = readFileSync(IMAGE)
    const out = await remover.cut(src)
    const meta = await sharp(out).metadata()
    const srcMeta = await sharp(src).metadata()
    expect([meta.width, meta.height, meta.channels]).toEqual([srcMeta.width, srcMeta.height, 4])
    const { data } = await sharp(out).raw().toBuffer({ resolveWithObject: true })
    let clear = 0
    let solid = 0
    let hidden = 0
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) {
        clear++
        if (data[i] || data[i + 1] || data[i + 2]) hidden++
      }
      if (data[i + 3] === 255) solid++
    }
    const n = data.length / 4
    console.log(`device ${remover.status().device}, clear ${((clear / n) * 100).toFixed(1)}%, solid ${((solid / n) * 100).toFixed(1)}%`)
    expect(clear / n).toBeGreaterThan(0.05)
    expect(solid / n).toBeGreaterThan(0.3)
    // Nothing of the old background hides under clear pixels.
    expect(hidden).toBe(0)
    if (process.env['BABU_REMBG_OUT']) await sharp(out).toFile(process.env['BABU_REMBG_OUT'])
  }, 120_000)
})
