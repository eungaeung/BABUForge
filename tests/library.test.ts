import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '@core/core'
import type { Cipher } from '@core/secrets'
import { readPngText, writePngText } from '@core/png-meta'

const cipher: Cipher = { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() }
let core: Core
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'babu-lib-'))
  core = createCore({ version: 't', dataDir: dir, picturesDir: dir, cipher })
})
afterEach(() => {
  core.close()
  rmSync(dir, { recursive: true, force: true })
})

/** A real, decodable RGB PNG (gradient), so the upscaler can read it. */
function png(w: number, h: number): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(td))
    return Buffer.concat([len, td, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr.set([8, 2, 0, 0, 0], 8)
  const raw = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set([x * 8, y * 8, 128], y * (w * 3 + 1) + 1 + x * 3)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ])
}

const add = (name: string, patch: Partial<Parameters<Core['images']['insert']>[0]> = {}) => {
  const path = join(dir, name)
  writeFileSync(path, writePngText(png(32, 32), { Comment: '{"prompt":"1girl"}' }))
  return core.images.insert({ path, source: 'basic', createdAt: Date.now(), model: null, seed: 1, width: 32, height: 32, params: null, ...patch })
}

describe('library query', () => {
  it('filters by source, favorite, model and text, with paging', () => {
    const a = add('a.png', { model: 'nai-diffusion-5-full', params: { prompt: 'red hair, smile' } as never })
    add('b.png', { source: 'scene', model: 'nai-diffusion-4-5-full' })
    const c = add('c_100%.png', { source: 'upscale' })
    core.images.setFavorite(a.id, true)
    expect(core.images.query({}).total).toBe(3)
    expect(core.images.query({ sources: ['scene', 'upscale'] }).items.map((i) => i.source).sort()).toEqual(['scene', 'upscale'])
    expect(core.images.query({ favorite: true }).items.map((i) => i.id)).toEqual([a.id])
    expect(core.images.query({ model: 'nai-diffusion-4-5-full' }).total).toBe(1)
    expect(core.images.query({ text: 'red hair' }).items.map((i) => i.id)).toEqual([a.id])
    // % in a search is a literal character, not a wildcard.
    expect(core.images.query({ text: '100%' }).items.map((i) => i.id)).toEqual([c.id])
    expect(core.images.query({ limit: 2, offset: 2 }).items).toHaveLength(1)
    expect(core.images.query({ order: 'oldest', limit: 1 }).items[0]!.id).toBe(a.id)
    expect(core.images.models()).toEqual(['nai-diffusion-4-5-full', 'nai-diffusion-5-full'])
  })
})

describe('editor', () => {
  it('refuses upscaling until the engine is installed', () => {
    expect(core.editor.status().engine.installed).toBe(false)
    expect(() => core.editor.enqueue([join(dir, 'x.png')], { tool: 'upscale' })).toThrow('엔진')
  })

  const settle = async (): Promise<void> => {
    for (let i = 0; i < 600 && core.editor.status().jobs.some((j) => ['pending', 'running'].includes(j.status)); i++) {
      await new Promise((r) => setTimeout(r, 100))
    }
  }

  it('converts formats with quality and metadata choices, never overwriting', async () => {
    const src = add('conv.png')
    core.editor.enqueue([src.path], { tool: 'convert', format: 'webp', quality: 80, keepMeta: true, suffix: '' })
    core.editor.enqueue([src.path], { tool: 'convert', format: 'png', keepMeta: false, suffix: '' })
    await settle()
    const [a, b] = core.editor.status().jobs
    expect(a!.status, a!.error).toBe('done')
    expect(a!.outputPath!.endsWith('conv.webp')).toBe(true)
    expect(b!.outputPath!.endsWith('conv_2.png')).toBe(true)
    const { readImageText } = await import('@core/image-io')
    expect((await readImageText(readFileSync(a!.outputPath!))).Comment).toBe('{"prompt":"1girl"}')
    expect(await readImageText(readFileSync(b!.outputPath!))).toEqual({})
    // Results of library images are added to the library.
    expect(core.images.byPath(a!.outputPath!)).toMatchObject({ source: 'edited', width: 32, height: 32 })
  })

  it('writes into a chosen folder with a suffix', async () => {
    const src = add('f.png')
    const out = join(dir, 'out')
    core.editor.enqueue([src.path], { tool: 'convert', format: 'jpeg', quality: 70, outputMode: 'folder', outputDir: out, suffix: '_small' })
    await settle()
    expect(core.editor.status().jobs[0]!.outputPath).toBe(join(out, 'f_small.jpg'))
  })

  // Uses the engine unpacked during development (scratchpad); skipped where it is not present.
  const ENGINE = process.env['BABU_TEST_ESRGAN'] ?? ''
  it.skipIf(!ENGINE || !existsSync(join(ENGINE, 'realesrgan-ncnn-vulkan.exe')))('upscales on the GPU, lists GPUs and keeps the metadata', async () => {
    cpSync(ENGINE, join(dir, 'upscaler'), { recursive: true })
    const gpus = await core.editor.probeGpus()
    expect(gpus.length).toBeGreaterThan(0)
    const src = add('src.png')
    core.editor.enqueue([src.path], { tool: 'upscale', model: 'realesr-animevideov3', scale: 2, format: 'webp', quality: 90 })
    await settle()
    const done = core.editor.status().jobs[0]!
    expect(done.status, done.error).toBe('done')
    expect(done.outputPath!.endsWith('src_x2.webp')).toBe(true)
    const out = core.images.byPath(done.outputPath!)!
    expect(out).toMatchObject({ source: 'upscale', width: 64, height: 64 })
    const { readImageText } = await import('@core/image-io')
    expect((await readImageText(readFileSync(done.outputPath!))).Comment).toBe('{"prompt":"1girl"}')
  }, 120_000)
})
