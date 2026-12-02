import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '@core/core'
import { snapshotWorkspace } from '@core/workspace'
import type { NaiPayload } from '@shared/nai/payload'
import { buildPayload } from '@shared/nai/payload'
import { estimateCost } from '@shared/nai/cost'
import { DEFAULT_PARAMS } from '@shared/nai/params'
import { MODEL } from '@shared/nai/models'
import { DEFAULT_WORKSPACE, newBlock } from '@shared/workspace'
import { bucketFor, canvasFor, inpaintingModel, typeForModel, withSameOutfit } from '@shared/references'

let core: Core
let dir: string
let sent: NaiPayload[]
const png = (w: number, h: number, color = '#c33'): Promise<Buffer> => sharp({ create: { width: w, height: h, channels: 3, background: color } }).png().toBuffer()

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'babu-refs-'))
  sent = []
  const out = await png(832, 1216)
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
        return out
      }
    }
  })
  core.tokens.write('pst-x')
  core.settings.update({ freeOnly: false })
})
afterEach(() => {
  core.close()
  rmSync(dir, { recursive: true, force: true })
})

const settle = async (): Promise<void> => {
  for (let i = 0; i < 300 && core.queue.list().some((j) => ['pending', 'running'].includes(j.status)); i++) await new Promise((r) => setTimeout(r, 10))
}

describe('reference rules', () => {
  it('maps types per model', () => {
    expect(typeForModel('costume', MODEL.v45Full)).toBeNull()
    expect(typeForModel('character_mainoutfit', MODEL.v45Full)).toBe('character')
    expect(typeForModel('character&style_anyoutfit', MODEL.v5Full)).toBe('character&style_anyoutfit')
    expect(withSameOutfit('character', true)).toBe('character_mainoutfit')
    expect(inpaintingModel(MODEL.v5Curated)).toBe('nai-diffusion-4-5-curated-inpainting')
  })
  it('fits V5 buckets and V4.5 canvases', () => {
    const b = bucketFor(832, 1216)
    expect(b.w * b.h).toBeLessThanOrEqual(1024 * 1024)
    expect(b.w % 64).toBe(0)
    expect(canvasFor(1216, 832)).toEqual({ w: 1536, h: 1024 })
    expect(canvasFor(1000, 1000)).toEqual({ w: 1472, h: 1472 })
  })
  it('charges 5 Anlas per reference even when the image is free', () => {
    const e = estimateCost({ model: MODEL.v45Full, width: 832, height: 1216, steps: 28, count: 2, refCount: 2 }, { tier: 'opus', expired: false, anlas: 0 })
    expect(e.total).toBe(20)
    expect(e.free).toBe(false)
    expect(e.misses).toContain('references')
  })
})

describe('payload', () => {
  it('sends references with V4.5 fidelity and clamps strength', () => {
    const p = buildPayload({ ...DEFAULT_PARAMS, model: MODEL.v45Full }, 9, {
      refs: [
        { type: 'character', strength: 3, fidelity: 0.7, imageBase64: 'AAA' },
        { type: 'costume', strength: 1, fidelity: 1, imageBase64: 'BBB' }
      ]
    }).parameters
    expect(p.director_reference_descriptions).toEqual([{ caption: { base_caption: 'character', char_captions: [] }, legacy_uc: false }])
    expect(p.director_reference_strength_values).toEqual([1])
    expect((p.director_reference_secondary_strength_values as number[])[0]).toBeCloseTo(0.3)
    expect(p.director_reference_images).toEqual(['AAA'])
  })
  it('builds img2img and infill requests', () => {
    const i2i = buildPayload(DEFAULT_PARAMS, 100, { source: { imageBase64: 'IMG', strength: 0.6, noise: 0.1 } })
    expect(i2i.action).toBe('img2img')
    expect(i2i.parameters).toMatchObject({ strength: 0.6, noise: 0.1, extra_noise_seed: 99, image: 'IMG', color_correct: false })
    const inf = buildPayload({ ...DEFAULT_PARAMS, model: MODEL.v5Full }, 5, {
      source: { imageBase64: 'IMG', strength: 0.8, noise: 0, maskBase64: 'MASK' },
      refs: [{ type: 'character', strength: 1, fidelity: 1, imageBase64: 'R' }]
    })
    expect(inf.action).toBe('infill')
    expect(inf.parameters).toMatchObject({ request_type: 'NativeInfillingRequest', mask: 'MASK', inpaintImg2ImgStrength: 0.8 })
    // V5 inpainting takes no references.
    expect('director_reference_images' in inf.parameters).toBe(false)
  })
})

describe('generation with references and sources', () => {
  it('sends switched-on and character-linked references, fitted to the model', async () => {
    const char = core.characters.create({ folderId: null, name: 'A', prompt: 'girl', negativePrompt: '' })
    const r1 = core.refs.create(null, 'r1', await png(600, 900), 'r1.png', { type: 'style', strength: 0.5, fidelity: 1 })
    const r2 = core.refs.create(null, 'r2', await png(1200, 700), 'r2.png', { type: 'character', strength: 0.8, fidelity: 0.6 })
    core.refs.setLinks(char.id, [r2.id])
    const ws = { ...DEFAULT_WORKSPACE, blocks: [newBlock('m', 'x')], characterIds: [char.id], referenceIds: [r1.id], params: { ...DEFAULT_WORKSPACE.params, model: MODEL.v45Full } }
    const job = snapshotWorkspace(ws, core.characters, core.fragments, {}, core.refs)
    expect(job.base.references).toHaveLength(2)
    await core.queue.enqueue(job.base, 2, { make: job.make })
    await settle()
    expect(core.queue.list()[0]!.status).toBe('done')
    expect(sent).toHaveLength(2)
    const imgs = sent[0]!.parameters.director_reference_images as string[]
    const sizes = await Promise.all(imgs.map(async (b) => (await sharp(Buffer.from(b, 'base64')).metadata()).width + 'x' + (await sharp(Buffer.from(b, 'base64')).metadata()).height))
    expect(sizes).toEqual(['1024x1536', '1536x1024'])
  })

  it('inpaints with the inpainting model, a snapped mask and a resized source', async () => {
    const srcPath = join(dir, 'src.png')
    writeFileSync(srcPath, await png(800, 1200, '#36a'))
    const maskPath = join(dir, 'mask.png')
    const mask = await sharp({ create: { width: 800, height: 1200, channels: 3, background: '#000' } })
      .composite([{ input: await png(3, 3, '#fff'), left: 10, top: 10 }])
      .png()
      .toBuffer()
    writeFileSync(maskPath, mask)
    const ws = { ...DEFAULT_WORKSPACE, blocks: [newBlock('m', 'x')], source: { path: srcPath, strength: 0.7, noise: 0, maskPath }, params: { ...DEFAULT_WORKSPACE.params, model: MODEL.v45Full, width: 832, height: 1216 } }
    const job = snapshotWorkspace(ws, core.characters, core.fragments, {}, core.refs)
    await core.queue.enqueue(job.base, 1, { make: job.make })
    await settle()
    const p = sent[0]!
    expect(p.model).toBe('nai-diffusion-4-5-full-inpainting')
    expect(p.action).toBe('infill')
    const m = await sharp(Buffer.from(p.parameters.mask as string, 'base64')).raw().toBuffer({ resolveWithObject: true })
    expect([m.info.width, m.info.height]).toEqual([832, 1216])
    // The 3×3 dot became a whole 8×8 block.
    const at = (x: number, y: number): number => m.data[(y * m.info.width + x) * m.info.channels]!
    expect(at(8, 8)).toBe(255)
    expect(at(15, 15)).toBe(255)
    expect(at(40, 40)).toBe(0)
    const s = await sharp(Buffer.from(p.parameters.image as string, 'base64')).metadata()
    expect([s.width, s.height]).toEqual([832, 1216])
  })
})
