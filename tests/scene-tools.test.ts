import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '@core/core'
import type { Cipher } from '@core/secrets'
import { syncPreset } from '@core/scene-sync'
import { bulkImages, exportPreset, importPreset, zipSceneImages } from '@core/scene-tools'
import { DEFAULT_WORKSPACE } from '@shared/workspace'

const cipher: Cipher = { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() }
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 3, 64, 0, 0, 4, 192])
let core: Core
let dir: string
let root: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'babu-tools-'))
  root = join(dir, 'scenes')
  core = createCore({ version: 't', dataDir: dir, picturesDir: dir, cipher })
  core.settings.update({ sceneSaveDir: root })
})
afterEach(() => {
  core.close()
  rmSync(dir, { recursive: true, force: true })
})

const preset = (folderId: number | null, name: string) =>
  core.changeTree('scene_preset', () => core.scenes.createPreset(folderId, name, DEFAULT_WORKSPACE))
const scene = (presetId: number, name: string) => core.changeTree('scene_preset', () => core.scenes.createScene(presetId, name))
const addImage = (sceneId: number, file: string, favorite = false) => {
  const path = join(core.scenes.dirOf(sceneId), file)
  writeFileSync(path, PNG)
  const rec = core.images.insert({ path, source: 'scene', createdAt: Date.now(), model: null, seed: null, width: 832, height: 1216, params: null, sceneId })
  if (favorite) core.images.setFavorite(rec.id, true)
  return rec
}

describe('scene folders', () => {
  it('creates folders on creation and refuses duplicate names', () => {
    const f = core.changeTree('scene_preset', () => core.trees.scene_preset.createFolder(null, 'Series'))
    const p = preset(f.id, 'Daily')
    const s = scene(p.id, 'Classroom')
    expect(existsSync(join(root, 'Series', 'Daily', 'Classroom'))).toBe(true)

    // Auto names get a number; renames to a taken name are refused.
    expect(scene(p.id, 'Classroom').name).toBe('Classroom 2')
    expect(preset(f.id, 'Daily').name).toBe('Daily 2')
    expect(() => core.scenes.updateScene(s.id, { name: 'classroom 2' })).toThrow('같은 이름')
    expect(() => core.scenes.renamePreset(p.id, 'Daily 2')).toThrow('같은 이름')
    const other = core.changeTree('scene_preset', () => core.trees.scene_preset.createFolder(null, 'Other'))
    expect(() => core.trees.scene_preset.updateFolder(other.id, { name: 'series' })).toThrow('같은 이름')
  })

  it('renaming a folder moves one directory, including empty presets', () => {
    const f = core.changeTree('scene_preset', () => core.trees.scene_preset.createFolder(null, 'Old'))
    const p = preset(f.id, 'P')
    preset(f.id, 'Empty')
    const s = scene(p.id, 'S')
    const img = addImage(s.id, 'a.png')
    core.changeTree('scene_preset', () => core.trees.scene_preset.updateFolder(f.id, { name: 'New' }))
    expect(readdirSync(root).sort()).toEqual(['New'])
    expect(readdirSync(join(root, 'New')).sort()).toEqual(['Empty', 'P'])
    expect(core.images.get(img.id)!.path).toBe(join(root, 'New', 'P', 'S', 'a.png'))
    expect(core.scenes.dirOf(s.id)).toBe(join(root, 'New', 'P', 'S'))
  })
})

describe('preset sync', () => {
  it('adds new files, drops missing ones and follows moves', async () => {
    const p = preset(null, 'P')
    const a = scene(p.id, 'A')
    const b = scene(p.id, 'B')
    const gone = addImage(a.id, 'gone.png')
    const mover = addImage(a.id, 'mover.png', true)
    rmSync(gone.path)
    renameSync(mover.path, join(core.scenes.dirOf(b.id), 'mover.png'))
    writeFileSync(join(core.scenes.dirOf(b.id), 'outside.png'), PNG)
    writeFileSync(join(core.scenes.dirOf(b.id), 'notes.txt'), 'x')

    expect(await syncPreset(core, p.id)).toEqual({ added: 1, removed: 1, moved: 1 })
    expect(core.images.forScene(a.id)).toHaveLength(0)
    const inB = core.images.forScene(b.id)
    expect(inB.map((i) => i.path.split(/[\\/]/).pop()).sort()).toEqual(['mover.png', 'outside.png'])
    expect(inB.find((i) => i.path.endsWith('mover.png'))!.favorite).toBe(true)
    expect(inB.find((i) => i.path.endsWith('outside.png'))).toMatchObject({ width: 832, height: 1216 })
    expect(await syncPreset(core, p.id)).toEqual({ added: 0, removed: 0, moved: 0 })
  })
})

describe('preset tools', () => {
  it('exports and imports a preset with its scenes and characters', () => {
    const card = core.characters.create({ folderId: null, name: 'Mina', prompt: 'girl', negativePrompt: '' })
    const p = preset(null, 'P')
    core.workspaces.put(`preset:${p.id}`, { ...DEFAULT_WORKSPACE, characterIds: [card.id] })
    const s = scene(p.id, 'S')
    core.scenes.updateScene(s.id, { prompt: 'classroom', negativePrompt: 'chair', width: 1216, height: 832 })
    const file = JSON.parse(JSON.stringify(exportPreset(core, p.id)))

    const id = core.changeTree('scene_preset', () => importPreset(core, file, null))
    expect(core.scenes.preset(id)!.name).toBe('P 2')
    expect(core.scenes.scenes(id)[0]).toMatchObject({ name: 'S', prompt: 'classroom', negativePrompt: 'chair', width: 1216, height: 832 })
    // The same card is reused instead of copied.
    expect(core.workspaces.get(`preset:${id}`).characterIds).toEqual([card.id])
    expect(() => importPreset(core, { hello: 1 }, null)).toThrow('프리셋 파일')
  })

  it('zips favorites, or the newest image when a scene has none', async () => {
    const p = preset(null, 'P')
    const a = scene(p.id, 'A')
    const b = scene(p.id, 'B')
    addImage(a.id, '1.png', true)
    addImage(a.id, '2.png')
    addImage(a.id, '3.png', true)
    addImage(b.id, 'old.png')
    addImage(b.id, 'new.png')
    const { data, count } = await zipSceneImages(core, [a.id, b.id])
    const names = Object.keys((await JSZip.loadAsync(data)).files).sort()
    expect(count).toBe(3)
    expect(names).toEqual(['A.png', 'A_2.png', 'B.png'])
  })

  it('deletes unfavorited images into the trash folder, never for good', async () => {
    const p = preset(null, 'P')
    const a = scene(p.id, 'A')
    const keep = addImage(a.id, 'keep.png', true)
    const drop = addImage(a.id, 'drop.png')
    const first = await bulkImages(core, [a.id], 'delete-unfavorited')
    expect(first.count).toBe(1)
    expect(existsSync(keep.path)).toBe(true)
    expect(existsSync(drop.path)).toBe(false)
    expect(core.images.get(drop.id)).toBeNull()
    // Undo puts the file and its history row back.
    expect(core.undo.restore(first.undo!)).toBe(1)
    expect(existsSync(drop.path)).toBe(true)
    expect(core.images.get(drop.id)?.path).toBe(drop.path)
    // Deleted again and left to expire: it reaches the trash folder.
    const second = await bulkImages(core, [a.id], 'delete-unfavorited')
    await core.undo.flush(second.undo!)
    expect(core.undo.restore(second.undo!)).toBe(0)
    expect(readdirSync(join(dir, 'trash')).some((f) => f.endsWith('drop.png'))).toBe(true)
    expect((await bulkImages(core, [a.id], 'clear-favorites')).count).toBe(1)
    expect(core.images.get(keep.id)!.favorite).toBe(false)
  })
})

it('keeps an empty folder for a scene made before any image', () => {
  const p = preset(null, 'P')
  const s = scene(p.id, 'S')
  mkdirSync(core.scenes.dirOf(s.id), { recursive: true })
  expect(existsSync(core.scenes.dirOf(s.id))).toBe(true)
})
