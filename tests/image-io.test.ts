import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { encodeImage, imageSize, readImageText } from '@core/image-io'

const META = { Description: '1girl, "안녕"', Comment: '{"prompt":"1girl, \\"안녕\\"","seed":7}', Software: 'NovelAI' }

async function samplePng(): Promise<Buffer> {
  return sharp({ create: { width: 40, height: 30, channels: 4, background: { r: 200, g: 40, b: 40, alpha: 0.5 } } }).png().toBuffer()
}

describe('image io', () => {
  for (const format of ['png', 'webp', 'jpeg'] as const) {
    it(`${format}: keeps the generation text when asked`, async () => {
      const out = await encodeImage(await samplePng(), { format, quality: 85, keepMeta: true }, META)
      expect(await readImageText(out)).toEqual(META)
      expect(await imageSize(out)).toEqual({ width: 40, height: 30 })
    })

    it(`${format}: strips it when not`, async () => {
      const out = await encodeImage(await samplePng(), { format, quality: 85, keepMeta: false }, META)
      expect(await readImageText(out)).toEqual({})
    })
  }

  it('quality changes WebP size; 100 is lossless', async () => {
    const big = await sharp({ create: { width: 256, height: 256, channels: 3, background: '#888' } })
      .composite([{ input: Buffer.from('<svg width="256" height="256"><circle cx="128" cy="128" r="100" fill="red"/></svg>') }])
      .png()
      .toBuffer()
    const low = await encodeImage(big, { format: 'webp', quality: 20, keepMeta: false })
    const high = await encodeImage(big, { format: 'webp', quality: 95, keepMeta: false })
    expect(low.length).toBeLessThan(high.length)
    const lossless = await encodeImage(big, { format: 'webp', quality: 100, keepMeta: false })
    expect((await sharp(lossless).raw().toBuffer()).equals(await sharp(big).removeAlpha().raw().toBuffer())).toBe(true)
  })

  it('saves a transparent picture as lossless WebP when asked, an opaque one at the quality', async () => {
    // Half clear, with colour noise hidden under the clear half (what lossy WebP smears).
    const w = 64
    const raw = Buffer.alloc(w * w * 4)
    for (let i = 0; i < w * w; i++) {
      raw[i * 4] = (i * 37) % 256
      raw[i * 4 + 1] = (i * 91) % 256
      raw[i * 4 + 2] = (i * 13) % 256
      raw[i * 4 + 3] = i % w < w / 2 ? 0 : 255
    }
    const clear = await sharp(raw, { raw: { width: w, height: w, channels: 4 } }).png().toBuffer()
    const pixels = async (b: Buffer): Promise<Buffer> => sharp(b).ensureAlpha().raw().toBuffer()
    const kept = await encodeImage(clear, { format: 'webp', quality: 80, keepMeta: false, transparentLossless: true })
    const lossy = await encodeImage(clear, { format: 'webp', quality: 80, keepMeta: false, transparentLossless: false })
    // Lossless keeps every visible pixel and the alpha exactly.
    const a = await pixels(kept)
    const src = await pixels(clear)
    for (let i = 0; i < w * w; i++) {
      expect(a[i * 4 + 3]).toBe(src[i * 4 + 3])
      if (src[i * 4 + 3] === 255) expect([a[i * 4], a[i * 4 + 1], a[i * 4 + 2]]).toEqual([src[i * 4], src[i * 4 + 1], src[i * 4 + 2]])
    }
    expect((await pixels(lossy)).equals(src)).toBe(false)

    const opaque = await sharp(raw, { raw: { width: w, height: w, channels: 4 } }).removeAlpha().png().toBuffer()
    const o1 = await encodeImage(opaque, { format: 'webp', quality: 80, keepMeta: false, transparentLossless: true })
    const o2 = await encodeImage(opaque, { format: 'webp', quality: 80, keepMeta: false })
    expect(o1.equals(o2)).toBe(true)
  })

  it('reads a NovelAI-style WebP whose UserComment is the Comment JSON itself', async () => {
    const webp = await sharp(await samplePng())
      .webp()
      .withExif({ IFD2: { UserComment: '{"prompt":"x","seed":1}' } })
      .toBuffer()
    expect(await readImageText(webp)).toEqual({ Comment: '{"prompt":"x","seed":1}' })
  })
})
