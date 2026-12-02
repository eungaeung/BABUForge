import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '@core/core'
import { hasTransparency } from '@core/detail-inpaint'
import { prepareSourceImage } from '@core/refs'
import { buildApp, KEY_HEADER } from '@core/server'
import { snapshotWorkspace } from '@core/workspace'
import type { NaiPayload } from '@shared/nai/payload'
import { MODEL } from '@shared/nai/models'
import { DEFAULT_WORKSPACE, newBlock } from '@shared/workspace'
import { detailSize, sanitizeSource } from '@shared/references'
import { parsePicks, resolveFragments, stripPicks } from '@shared/fragments'

let core: Core
let dir: string
let sent: NaiPayload[]
const png = (w: number, h: number, color: string): Promise<Buffer> => sharp({ create: { width: w, height: h, channels: 3, background: color } }).png().toBuffer()

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'babu-detail-'))
  sent = []
  core = createCore({
    version: 't',
    dataDir: dir,
    picturesDir: dir,
    cipher: { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() },
    queue: {
      subscription: async () => ({ tier: 'opus', expired: false, anlas: 999, usage: { percent: 50, purchasedPercent: 0, isNegative: false, timeUntilNextPercent: 60 } }),
      sleep: async () => {},
      // NovelAI paints the whole request red.
      generate: async (_t, p) => {
        sent.push(p)
        return png(p.parameters.width as number, p.parameters.height as number, '#f00')
      }
    }
  })
  core.tokens.write('pst-x')
})
afterEach(() => {
  core.close()
  rmSync(dir, { recursive: true, force: true })
})

const settle = async (): Promise<void> => {
  for (let i = 0; i < 300 && core.queue.list().some((j) => ['pending', 'running'].includes(j.status)); i++) await new Promise((r) => setTimeout(r, 10))
}

describe('세부 인페인트', () => {
  it('sizes the request to the free limit, keeping the shape', () => {
    expect(detailSize(240, 240)).toEqual({ width: 1024, height: 1024 })
    const tall = detailSize(200, 400)
    expect(tall.width % 64).toBe(0)
    expect(tall.height % 64).toBe(0)
    expect(tall.width * tall.height).toBeLessThanOrEqual(1024 * 1024)
    expect(tall.height / tall.width).toBeCloseTo(2, 0)
    // A region larger than the limit is shrunk instead.
    expect(detailSize(3000, 3000)).toEqual({ width: 1024, height: 1024 })
  })

  it('keeps a region only with a mask', () => {
    expect(sanitizeSource({ path: 'a.png', strength: 1, noise: 0, maskPath: 'm.png', region: { x: 1, y: 2, w: 64, h: 64 } })?.region).toEqual({ x: 1, y: 2, w: 64, h: 64 })
    expect(sanitizeSource({ path: 'a.png', strength: 0.5, noise: 0, region: { x: 1, y: 2, w: 64, h: 64 } })?.region).toBeUndefined()
    expect(sanitizeSource({ path: 'a.png', strength: 1, noise: 0, maskPath: 'm.png', region: { x: 1, y: 2, w: 8, h: 64 } })?.region).toBeUndefined()
  })

  it('sends the enlarged region and pastes the result back where the mask is painted', async () => {
    const srcPath = join(dir, 'src.png')
    writeFileSync(srcPath, await png(800, 1200, '#00f'))
    const maskPath = join(dir, 'mask.png')
    // Mask: a white square at 150..250 × 250..350, inside the region 80..320 × 180..420.
    const mask = await sharp({ create: { width: 800, height: 1200, channels: 3, background: '#000' } })
      .composite([{ input: await png(100, 100, '#fff'), left: 150, top: 250 }])
      .png()
      .toBuffer()
    writeFileSync(maskPath, mask)
    const region = { x: 80, y: 180, w: 240, h: 240 }
    const ws = {
      ...DEFAULT_WORKSPACE,
      blocks: [newBlock('m', 'face')],
      source: { path: srcPath, strength: 1, noise: 0, maskPath, region },
      params: { ...DEFAULT_WORKSPACE.params, model: MODEL.v45Full, width: 832, height: 1216 }
    }
    const job = snapshotWorkspace(ws, core.characters, core.fragments, {}, core.refs)
    expect([job.base.width, job.base.height]).toEqual([1024, 1024])
    await core.queue.enqueue(job.base, 1, { make: job.make })
    await settle()

    const p = sent[0]!
    expect(p.action).toBe('infill')
    const sentImage = await sharp(Buffer.from(p.parameters.image as string, 'base64')).metadata()
    expect([sentImage.width, sentImage.height]).toEqual([1024, 1024])
    // The mask square sits at the same place inside the enlarged region.
    const m = await sharp(Buffer.from(p.parameters.mask as string, 'base64')).raw().toBuffer({ resolveWithObject: true })
    const maskAt = (x: number, y: number): number => m.data[(y * m.info.width + x) * m.info.channels]!
    expect(maskAt(512, 512)).toBe(255)
    expect(maskAt(40, 40)).toBe(0)

    const [rec] = core.images.list('basic')
    expect([rec!.width, rec!.height]).toEqual([800, 1200])
    const out = await sharp(readFileSync(rec!.path)).raw().toBuffer({ resolveWithObject: true })
    expect([out.info.width, out.info.height]).toEqual([800, 1200])
    const at = (x: number, y: number): number[] => {
      const o = (y * out.info.width + x) * out.info.channels
      return [out.data[o]!, out.data[o + 1]!, out.data[o + 2]!]
    }
    expect(at(200, 300)).toEqual([255, 0, 0]) // painted: the result
    expect(at(100, 200)).toEqual([0, 0, 255]) // in the region but not painted: the source
    expect(at(600, 900)).toEqual([0, 0, 255]) // outside the region
  })
})

describe('a source with a transparent background', () => {
  const SIZE = 256
  type Px = [number, number, number, number]
  const rgba = (paint: (x: number, y: number) => Px): Promise<Buffer> => {
    const raw = Buffer.alloc(SIZE * SIZE * 4)
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) raw.set(paint(x, y), (y * SIZE + x) * 4)
    return sharp(raw, { raw: { width: SIZE, height: SIZE, channels: 4 } }).png().toBuffer()
  }
  const inFigure = (x: number, y: number): boolean => x >= 64 && x < 192 && y >= 64 && y < 192
  /** Blue figure; the clear background hides bright smears and alpha 0/1, like NovelAI's lossy WebP files. */
  const source = (): Promise<Buffer> => rgba((x, y) => (inFigure(x, y) ? [0, 0, 255, 254 + (x % 2)] : [(x * 37) % 256, (y * 91) % 256, 200, x % 2]))
  /** Painted from inside the figure out over the background: x 160..223, y 96..159. */
  const maskImage = (): Promise<Buffer> =>
    sharp({ create: { width: SIZE, height: SIZE, channels: 3, background: '#000' } })
      .composite([{ input: { create: { width: 64, height: 64, channels: 3, background: '#fff' } }, left: 160, top: 96 }])
      .png()
      .toBuffer()

  /** Runs one inpainting; `answer` is what NovelAI sends back. */
  const inpaint = async (model: string, answer: Buffer, region?: { x: number; y: number; w: number; h: number }) => {
    core.close()
    sent = []
    core = createCore({
      version: 't',
      dataDir: dir,
      picturesDir: dir,
      cipher: { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() },
      queue: {
        subscription: async () => ({ tier: 'opus', expired: false, anlas: 999, usage: { percent: 50, purchasedPercent: 0, isNegative: false, timeUntilNextPercent: 60 } }),
        sleep: async () => {},
        generate: async (_t, p) => {
          sent.push(p)
          return answer
        }
      }
    })
    core.tokens.write('pst-x')
    const path = join(dir, 'clear.png')
    writeFileSync(path, await source())
    const maskPath = join(dir, 'mask.png')
    writeFileSync(maskPath, await maskImage())
    const ws = {
      ...DEFAULT_WORKSPACE,
      blocks: [newBlock('m', 'ribbon')],
      source: { path, strength: 1, noise: 0, maskPath, ...(region ? { region } : {}) },
      params: { ...DEFAULT_WORKSPACE.params, model, width: SIZE, height: SIZE }
    }
    const job = snapshotWorkspace(ws, core.characters, core.fragments, {}, core.refs)
    await core.queue.enqueue(job.base, 1, { make: job.make })
    await settle()
    expect(core.queue.list().at(-1)!.error).toBeUndefined()
    const image = await sharp(Buffer.from(sent[0]!.parameters.image as string, 'base64')).raw().toBuffer({ resolveWithObject: true })
    const out = await sharp(readFileSync(core.images.list('basic')[0]!.path)).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const px = (r: typeof out, x: number, y: number): number[] => [...r.data.subarray((y * r.info.width + x) * r.info.channels, (y * r.info.width + x + 1) * r.info.channels)]
    return { params: sent[0]!.parameters, image, at: (x: number, y: number) => px(out, x, y), sentAt: (x: number, y: number) => px(image, x, y), out }
  }

  it('goes to V5 with its transparency, and what NovelAI leaves clear stays clear', async () => {
    // NovelAI draws a green ribbon over part of the mask and leaves the rest of it clear.
    const answer = await rgba((x, y) => (x >= 160 && x < 200 && y >= 112 && y < 144 ? [0, 255, 0, 255] : inFigure(x, y) ? [0, 0, 250, 255] : [255, 255, 255, 0]))
    const r = await inpaint(MODEL.v5Full, answer)

    // Sent as in the web client: RGBA, alpha repaired, nothing hidden under clear pixels.
    expect(r.image.info.channels).toBe(4)
    expect(r.sentAt(11, 10)).toEqual([0, 0, 0, 0])
    expect(r.sentAt(100, 100)).toEqual([0, 0, 255, 255])
    expect(r.params).toMatchObject({ straight_alpha: true, add_original_image: false })

    expect(r.at(195, 128)).toEqual([0, 255, 0, 255]) // ribbon over the background
    expect(r.at(212, 128)[3]).toBe(0) // painted over the background, left clear by NovelAI
    expect(r.at(100, 100)).toEqual([0, 0, 255, 255]) // not painted: the source, not NovelAI's copy
    expect(r.at(11, 10)).toEqual([0, 0, 0, 0])
    // No white and none of the hidden smears anywhere: visible pixels are only blue and green.
    for (let i = 0; i < r.out.data.length; i += 4) if (r.out.data[i + 3]! > 0) expect(r.out.data[i]).toBe(0)
  })

  it('keeps its transparency in 세부 인페인트 too', async () => {
    const region = { x: 128, y: 64, w: 128, h: 128 }
    // The answer covers the region only: a green upper half, the lower half clear.
    const answer = await sharp({ create: { width: 1024, height: 1024, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 0 } } })
      .composite([{ input: { create: { width: 1024, height: 512, channels: 3, background: '#0f0' } }, left: 0, top: 0 }])
      .png()
      .toBuffer()
    const r = await inpaint(MODEL.v5Full, answer, region)
    expect([r.image.info.width, r.image.info.channels]).toEqual([1024, 4])
    expect(r.at(210, 110)).toEqual([0, 255, 0, 255])
    expect(r.at(210, 145)[3]).toBe(0)
    expect(r.at(240, 80)[3]).toBe(0)
    for (let i = 0; i < r.out.data.length; i += 4) if (r.out.data[i + 3]! > 0) expect(r.out.data[i]).toBe(0)
  })

  it('goes to models without transparency on white, and stays clear outside the mask', async () => {
    const r = await inpaint(MODEL.v45Full, await png(SIZE, SIZE, '#f00'))
    expect(r.image.info.channels).toBe(3)
    expect(r.sentAt(10, 10)).toEqual([255, 255, 255])
    expect(r.params.add_original_image).toBe(true)
    expect(r.params.straight_alpha).toBeUndefined()
    expect(r.at(190, 128)).toEqual([255, 0, 0, 255])
    expect(r.at(10, 10)[3]).toBe(0)
  })

  it('does not take hidden metadata in the alpha channel for transparency', async () => {
    expect(await hasTransparency(await source())).toBe(true)
    expect(await hasTransparency(await rgba((x) => [9, 9, 9, 254 + (x % 2)]))).toBe(false)
    expect(await hasTransparency(await png(8, 8, '#123'))).toBe(false)
    // Stray pixels, as in ordinary V5 pictures, do not count; a small see-through spot does.
    expect(await hasTransparency(await rgba((x, y) => [9, 9, 9, y === 5 && x < 8 ? 236 : 254]))).toBe(false)
    expect(await hasTransparency(await rgba((x, y) => [9, 9, 9, y < 8 && x < 8 ? 128 : 255]))).toBe(true)
    // Gray with alpha decodes to two channels; it must still go out as RGBA.
    const gray = await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 90, g: 90, b: 90, alpha: 0.5 } } }).toColourspace('b-w').png().toBuffer()
    const meta = await sharp(Buffer.from(await prepareSourceImage(gray, 64, 64, true), 'base64')).metadata()
    expect([meta.width, meta.channels]).toEqual([64, 4])
  })
})

describe('copying an image', () => {
  it('always hands the clipboard a PNG, whatever the file is', async () => {
    const copied: Uint8Array[] = []
    core.desktop = { copyImage: async (data: Uint8Array) => void copied.push(data) } as unknown as NonNullable<Core['desktop']>
    const pngFile = await png(12, 10, '#0a0')
    const files = { 'a.png': pngFile, 'b.webp': await sharp(pngFile).webp().toBuffer(), 'c.jpg': await sharp(pngFile).jpeg().toBuffer(), 'wrong.png': await sharp(pngFile).webp().toBuffer() }
    for (const [name, data] of Object.entries(files)) {
      const path = join(dir, name)
      writeFileSync(path, data)
      const rec = core.images.insert({ path, source: 'basic', createdAt: 1, model: null, seed: null, width: 12, height: 10, params: null })
      const res = await buildApp(core, 'k', () => 4101).request(`http://127.0.0.1:4101/api/images/${rec.id}/copy`, { method: 'POST', headers: { host: '127.0.0.1:4101', [KEY_HEADER]: 'k' } })
      expect(res.status, name).toBe(200)
      expect((await sharp(Buffer.from(copied.at(-1)!)).metadata()).format, name).toBe('png')
    }
    expect(Buffer.from(copied[0]!).equals(pngFile)).toBe(true)
  })
})

describe('최종 프롬프트 picks', () => {
  it('marks random choices and follows chosen options', () => {
    const contents = new Map([['hair', 'red hair\nblue hair\n# note\ngreen hair']])
    const r = resolveFragments('1girl, <hair>, <smile|grin>', { contents, nextIndex: () => 0, choose: (k) => (k === 0 ? 2 : 1), mark: true })
    expect(stripPicks(r.text)).toBe('1girl, green hair, grin')
    const parts = parsePicks(r.text)
    expect(parts[0]).toBe('1girl, ')
    expect(parts[1]).toEqual({ occurrence: 0, count: 3, index: 2, parts: ['green hair'] })
    expect(parts[3]).toEqual({ occurrence: 1, count: 2, index: 1, parts: ['grin'] })
    // Without marks the text is plain.
    expect(resolveFragments('<smile|grin>', { contents, nextIndex: () => 0, choose: () => 0 }).text).toBe('smile')
  })
})
