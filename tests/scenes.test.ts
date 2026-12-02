import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '@core/core'
import { buildApp, KEY_HEADER } from '@core/server'
import type { Cipher } from '@core/secrets'
import type { NaiPayload } from '@shared/nai/payload'
import { DEFAULT_WORKSPACE, newBlock } from '@shared/workspace'
import { safeDirName, scenePrompt, type PresetView } from '@shared/scenes'

const cipher: Cipher = { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() }
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
let core: Core
let dir: string
let sent: NaiPayload[]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'babu-scene-'))
  sent = []
  core = createCore({
    version: 't',
    dataDir: dir,
    picturesDir: dir,
    cipher,
    queue: {
      subscription: async () => ({ tier: 'opus', expired: false, anlas: 0 }),
      sleep: async () => {},
      generate: async (_t, payload) => {
        sent.push(payload)
        return PNG
      }
    }
  })
  core.tokens.write('pst-x')
  core.settings.update({ sceneSaveDir: join(dir, 'scenes') })
  core.workspaces.put('main', {
    ...DEFAULT_WORKSPACE,
    blocks: [newBlock('m', '1girl')],
    params: { ...DEFAULT_WORKSPACE.params, model: 'nai-diffusion-4-5-full', qualityToggle: false }
  })
})
afterEach(() => {
  core.close()
  rmSync(dir, { recursive: true, force: true })
})

const PORT = 4000
const app = () => buildApp(core, 'k', () => PORT)
const call = async (method: string, path: string, body?: unknown): Promise<any> => {
  const res = await app().request(`http://127.0.0.1:${PORT}${path}`, {
    method,
    headers: { host: `127.0.0.1:${PORT}`, [KEY_HEADER]: 'k', 'content-type': 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  })
  return res.json()
}
const settle = async (): Promise<void> => {
  for (let i = 0; i < 200 && core.queue.list().some((j) => ['pending', 'running'].includes(j.status)); i++) {
    await new Promise((r) => setTimeout(r, 5))
  }
}

describe('scene helpers', () => {
  it('puts the scene prompt on its own line', () => {
    expect(scenePrompt('1girl, solo,', ', smile')).toBe('1girl, solo,\nsmile')
    expect(scenePrompt('', 'smile')).toBe('smile')
    expect(scenePrompt('a', '')).toBe('a')
  })
  it('makes Windows-safe folder names', () => {
    expect(safeDirName('a/b:c*?')).toBe('a_b_c__')
    expect(safeDirName('CON')).toBe('_CON')
    expect(safeDirName(' trail. ')).toBe('trail')
  })
})

describe('scene presets', () => {
  it('copies the Main workspace into a new preset and generates reserved images', async () => {
    const t = core.trees.scene_preset
    const f = t.createFolder(null, 'Hentaiz')
    const preset = await call('POST', '/api/scene-presets', { folderId: f.id, name: '애셔 기본' })
    expect(core.workspaces.get(`preset:${preset.id}`).blocks[0]!.text).toBe('1girl')

    const scene = await call('POST', '/api/scenes', { presetId: preset.id, name: '교실' })
    await call('PUT', `/api/scenes/${scene.id}`, { prompt: 'classroom' })
    await call('POST', `/api/scenes/${scene.id}/reserve`, { delta: 2 })
    expect((await call('POST', `/api/scene-presets/${preset.id}/generate`)).queued).toBe(2)
    await settle()

    expect(sent.map((p) => p.input)).toEqual(['1girl,\nclassroom', '1girl,\nclassroom'])
    const view: PresetView = await call('GET', `/api/scene-presets/${preset.id}`)
    expect(view.scenes[0]).toMatchObject({ reserved: 0, imageCount: 2, busy: false })
    const imgs = core.images.forScene(scene.id)
    expect(imgs[0]!.path).toContain(join('scenes', 'Hentaiz', '애셔 기본', '교실'))
    expect(existsSync(imgs[0]!.path)).toBe(true)
  })

  it('moves image folders when the tree changes and updates stored paths', async () => {
    const t = core.trees.scene_preset
    const f = t.createFolder(null, 'Old')
    const preset = await call('POST', '/api/scene-presets', { folderId: f.id, name: 'P' })
    const scene = await call('POST', '/api/scenes', { presetId: preset.id, name: 'S' })
    await call('POST', `/api/scenes/${scene.id}/generate-one`)
    await settle()
    const before = core.images.forScene(scene.id)[0]!.path

    await call('PATCH', `/api/tree/scene_preset/folders/${f.id}`, { name: 'New' })
    const after = core.images.forScene(scene.id)[0]!.path
    expect(after).toContain(join('scenes', 'New', 'P', 'S'))
    expect(existsSync(after)).toBe(true)
    expect(existsSync(before)).toBe(false)
    expect([...readFileSync(after)]).toEqual([...PNG])

    // Renaming the scene moves its folder too; generate-one did not use up a reservation.
    await call('PUT', `/api/scenes/${scene.id}`, { name: 'S2' })
    expect(core.images.forScene(scene.id)[0]!.path).toContain(join('New', 'P', 'S2'))
    expect(core.scenes.scene(scene.id)!.reserved).toBe(0)
  })

  it('uses the scene-only characters and size override', async () => {
    const card = core.characters.create({ folderId: null, name: 'lib', prompt: 'library girl', negativePrompt: '' })
    const preset = await call('POST', '/api/scene-presets', { folderId: null, name: 'P' })
    core.workspaces.put(`preset:${preset.id}`, { ...core.workspaces.get(`preset:${preset.id}`), characterIds: [card.id] })
    const scene = await call('POST', '/api/scenes', { presetId: preset.id, name: 'S' })
    await call('PUT', `/api/scenes/${scene.id}`, {
      width: 1216,
      height: 832,
      ownCharactersOn: true,
      ownCharacters: [
        { name: 'a', prompt: 'own boy', negativePrompt: '', enabled: true },
        { name: 'b', prompt: 'off', negativePrompt: '', enabled: false }
      ]
    })
    await call('POST', `/api/scenes/${scene.id}/generate-one`)
    await settle()
    expect((sent[0]!.parameters.characterPrompts as { prompt: string }[]).map((c) => c.prompt)).toEqual(['own boy'])
    expect([sent[0]!.parameters.width, sent[0]!.parameters.height]).toEqual([1216, 832])
  })

  it('duplicates next to the original and keeps two same-named presets in separate folders', async () => {
    const p1 = await call('POST', '/api/scene-presets', { folderId: null, name: 'Same' })
    const p2 = await call('POST', '/api/scene-presets', { folderId: null, name: 'Same' })
    const a = await call('POST', '/api/scenes', { presetId: p1.id, name: 'A' })
    await call('POST', '/api/scenes', { presetId: p1.id, name: 'B' })
    await call('POST', `/api/scenes/${a.id}/duplicate`)
    expect(core.scenes.scenes(p1.id).map((s) => s.name)).toEqual(['A', 'A 복사본', 'B'])
    const s2 = await call('POST', '/api/scenes', { presetId: p2.id, name: 'A' })
    expect(core.scenes.dirOf(a.id)).not.toBe(core.scenes.dirOf(s2.id))
  })
})
