import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createCore, type Core } from '@core/core'
import { readImageText } from '@core/image-io'
import { writePngText } from '@core/png-meta'
import { DEFAULT_WORKSPACE } from '@shared/workspace'
import { buildApp, KEY_HEADER } from '@core/server'

let core: Core
let dir: string
let png: Buffer

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'babu-fmt-'))
  png = writePngText(await sharp({ create: { width: 16, height: 24, channels: 3, background: '#4a8' } }).png().toBuffer(), {
    Comment: '{"prompt":"1girl"}'
  })
  core = createCore({
    version: 't',
    dataDir: dir,
    picturesDir: dir,
    cipher: { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() },
    queue: { subscription: async () => ({ tier: 'opus', expired: false, anlas: 0 }), sleep: async () => {}, generate: async () => png }
  })
  core.tokens.write('pst-x')
})
afterEach(() => {
  core.close()
  rmSync(dir, { recursive: true, force: true })
})

const settle = async (): Promise<void> => {
  for (let i = 0; i < 200 && core.queue.list().some((j) => ['pending', 'running'].includes(j.status)); i++) await new Promise((r) => setTimeout(r, 5))
}

it('names scene images after the scene and can save WebP with the data kept', async () => {
  core.settings.update({ saveFormat: 'webp', saveQuality: 80 })
  const p = core.changeTree('scene_preset', () => core.scenes.createPreset(null, 'P', DEFAULT_WORKSPACE))
  const s = core.changeTree('scene_preset', () => core.scenes.createScene(p.id, '교실'))
  const params = { ...DEFAULT_WORKSPACE.params, model: 'nai-diffusion-4-5-full', prompt: 'x', negativePrompt: '', characters: [], qualityToggle: false }
  await core.queue.enqueue(params, 2, { source: 'scene', sceneId: s.id })
  await settle()
  const names = core.images.forScene(s.id).map((i) => i.path.split(/[\\/]/).pop()).sort()
  expect(names).toEqual(['교실.webp', '교실_2.webp'])
  const file = core.images.forScene(s.id)[0]!.path
  expect(existsSync(file)).toBe(true)
  expect((await readImageText(readFileSync(file))).Comment).toBe('{"prompt":"1girl"}')
})

for (const format of ['png', 'webp'] as const) {
  it(`${format}: saves generated images without their data when asked, and still shows it in the app`, async () => {
    // Wiping data hidden in the alpha channel is covered in paint-fx.test.ts (encodeImage without keepMeta).
    core.settings.update({ saveFormat: format, saveQuality: 80, stripMetadata: true })
    const params = { ...DEFAULT_WORKSPACE.params, model: 'nai-diffusion-4-5-full', prompt: 'x', negativePrompt: '', characters: [], qualityToggle: false }
    await core.queue.enqueue(params, 1, { source: 'basic' })
    await settle()
    const rec = core.images.list('basic')[0]!
    const data = readFileSync(rec.path)
    expect(await readImageText(data)).toEqual({})
    expect((await sharp(data).metadata()).exif).toBeUndefined()

    const PORT = 4000
    const res = await buildApp(core, 'k', () => PORT).request(`http://127.0.0.1:${PORT}/api/images/${rec.id}/metadata`, {
      headers: { host: `127.0.0.1:${PORT}`, [KEY_HEADER]: 'k' }
    })
    expect(((await res.json()) as { prompt?: string }).prompt).toBe('1girl')
  })
}

it('scene cover prefers the newest favorite', () => {
  const p = core.changeTree('scene_preset', () => core.scenes.createPreset(null, 'P', DEFAULT_WORKSPACE))
  const s = core.changeTree('scene_preset', () => core.scenes.createScene(p.id, 'S'))
  const add = () => core.images.insert({ path: join(dir, `${Math.random()}.png`), source: 'scene', createdAt: 0, model: null, seed: null, width: 1, height: 1, params: null, sceneId: s.id })
  const a = add()
  add()
  core.images.setFavorite(a.id, true)
  add()
  expect(core.images.sceneStats([s.id]).get(s.id)).toEqual({ count: 3, cover: a.id })
})
