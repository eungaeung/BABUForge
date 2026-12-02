import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '@core/core'
import { buildApp, KEY_HEADER } from '@core/server'
import type { Cipher } from '@core/secrets'
import { DEFAULT_WORKSPACE, newBlock } from '@shared/workspace'

const cipher: Cipher = { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() }
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
let core: Core
let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'babu-sroot-'))
  core = createCore({
    version: 't',
    dataDir: dir,
    picturesDir: dir,
    cipher,
    queue: {
      subscription: async () => ({ tier: 'opus', expired: false, anlas: 0 }),
      sleep: async () => {},
      generate: async () => PNG
    }
  })
  core.tokens.write('pst-x')
  core.settings.update({ sceneSaveDir: join(dir, 'old') })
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
const call = async (method: string, path: string, body?: unknown): Promise<any> => {
  const res = await buildApp(core, 'k', () => PORT).request(`http://127.0.0.1:${PORT}${path}`, {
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

/** Folder "F" › preset "P" › scene "S" with one generated image. */
const sceneWithImage = async (): Promise<{ sceneId: number; presetId: number; path: string }> => {
  const f = core.trees.scene_preset.createFolder(null, 'F')
  const preset = await call('POST', '/api/scene-presets', { folderId: f.id, name: 'P' })
  const scene = await call('POST', '/api/scenes', { presetId: preset.id, name: 'S' })
  await call('POST', `/api/scenes/${scene.id}/generate-one`)
  await settle()
  return { sceneId: scene.id, presetId: preset.id, path: core.images.forScene(scene.id)[0]!.path }
}

const realPng = (): Promise<Buffer> => sharp({ create: { width: 8, height: 8, channels: 3, background: '#808080' } }).png().toBuffer()

describe('changing the scene save folder', () => {
  it('moves existing scene folders to the new root and removes the old empty ones', async () => {
    const { sceneId, path } = await sceneWithImage()
    const preview = await call('POST', '/api/scene-root/preview', { path: join(dir, 'new') })
    expect(preview).toMatchObject({ scenes: 1, elsewhere: 1, filesToMove: 1, existingFolders: 0, existingImages: 0 })

    const r = await call('POST', '/api/scene-root/apply', { path: join(dir, 'new'), move: true })
    expect(r.message).toContain('씬 1개를 새 폴더로 옮겼습니다')
    const moved = core.images.forScene(sceneId)[0]!.path
    expect(moved).toBe(join(dir, 'new', 'F', 'P', 'S', basename(path)))
    expect([...readFileSync(moved)]).toEqual([...PNG])
    expect(existsSync(path)).toBe(false)
    expect(existsSync(join(dir, 'old', 'F'))).toBe(false)
    expect(core.settings.get().sceneSaveDir).toBe(join(dir, 'new'))
    expect(core.scenes.dirOf(sceneId)).toBe(join(dir, 'new', 'F', 'P', 'S'))
  })

  it("merges into another program's folders with the same layout and adds the images there", async () => {
    const { sceneId, path } = await sceneWithImage()
    const theirs = join(dir, 'theirs', 'F', 'P', 'S')
    mkdirSync(theirs, { recursive: true })
    writeFileSync(join(theirs, 'old_1.png'), await realPng())
    writeFileSync(join(theirs, basename(path)), await realPng()) // same name as the app's file
    mkdirSync(join(dir, 'theirs', 'Other'), { recursive: true })
    writeFileSync(join(dir, 'theirs', 'Other', 'keep.txt'), 'x')

    const preview = await call('POST', '/api/scene-root/preview', { path: join(dir, 'theirs') })
    expect(preview).toMatchObject({ elsewhere: 1, existingFolders: 1, existingImages: 2 })

    const r = await call('POST', '/api/scene-root/apply', { path: join(dir, 'theirs'), move: true })
    expect(r.message).toContain('합친 씬 1개')
    expect(r.message).toContain('이미지 2장을 씬에 넣었습니다')

    const files = readdirSync(theirs).sort()
    const stem = basename(path, '.png')
    expect(files).toEqual([basename(path), `${stem} (2).png`, 'old_1.png'].sort())
    const paths = core.images.forScene(sceneId).map((i) => i.path).sort()
    expect(paths).toEqual(files.map((f) => join(theirs, f)).sort())
    // The app's own file kept its bytes under the new name; theirs was not overwritten.
    expect([...readFileSync(join(theirs, `${stem} (2).png`))]).toEqual([...PNG])
    expect(readFileSync(join(theirs, basename(path))).length).toBeGreaterThan(PNG.length)
    expect(existsSync(join(dir, 'theirs', 'Other', 'keep.txt'))).toBe(true)
    expect(existsSync(join(dir, 'old', 'F'))).toBe(false)
  })

  it('keeps existing scenes where they are with "새 씬만" and gives new scenes the new folder', async () => {
    const { sceneId, presetId, path } = await sceneWithImage()
    await call('POST', '/api/scene-root/apply', { path: join(dir, 'new'), move: false })
    expect(core.images.forScene(sceneId)[0]!.path).toBe(path)
    expect(core.scenes.dirOf(sceneId)).toBe(join(dir, 'old', 'F', 'P', 'S'))

    const fresh = await call('POST', '/api/scenes', { presetId, name: 'T' })
    expect(core.scenes.dirOf(fresh.id)).toBe(join(dir, 'new', 'F', 'P', 'T'))
    // No empty twin of the old scene's folder under the new root.
    expect(existsSync(join(dir, 'new', 'F', 'P', 'S'))).toBe(false)
  })

  it('moves scenes left in an older root when the setting already points at the new folder', async () => {
    const { sceneId, path } = await sceneWithImage()
    await call('POST', '/api/scene-presets', { folderId: null, name: 'Empty' })
    expect(existsSync(join(dir, 'old', 'Empty'))).toBe(true)
    // The setting changed the old way (typed in), so the scenes stayed behind.
    core.settings.update({ sceneSaveDir: join(dir, 'theirs') })
    const r = await call('POST', '/api/scene-root/apply', { path: join(dir, 'theirs'), move: true })
    expect(r.failed).toBe(0)
    expect(core.images.forScene(sceneId)[0]!.path).toBe(join(dir, 'theirs', 'F', 'P', 'S', basename(path)))
    expect(existsSync(join(dir, 'old', 'F'))).toBe(false)
    expect(existsSync(join(dir, 'old', 'Empty'))).toBe(false)
    expect(existsSync(join(dir, 'old'))).toBe(true)
  })

  it('goes back to the default folder with an empty path and refuses relative paths', async () => {
    const { sceneId } = await sceneWithImage()
    expect((await call('POST', '/api/scene-root/preview', { path: 'relative\\dir' })).error).toBeTruthy()
    await call('POST', '/api/scene-root/apply', { path: '', move: true })
    expect(core.settings.get().sceneSaveDir).toBe('')
    expect(core.scenes.dirOf(sceneId)).toBe(join(dir, 'BABUForge', 'scenes', 'F', 'P', 'S'))
    expect(existsSync(core.images.forScene(sceneId)[0]!.path)).toBe(true)
  })
})
