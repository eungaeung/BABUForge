import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '@core/core'
import { checkEaeFolders, importNais3, summarizeNais3 } from '@core/import-nais3'
import { DatabaseSync } from 'node:sqlite'
import sharp from 'sharp'
import { createHash } from 'node:crypto'
import type { Cipher } from '@core/secrets'
import { buildTree, type TreeNode } from '@shared/tree'

const cipher: Cipher = { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() }
let core: Core
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'babu-imp-'))
  core = createCore({ version: 't', dataDir: dir, picturesDir: dir, cipher })
})
afterEach(() => {
  core.close()
  rmSync(dir, { recursive: true, force: true })
})

const ALL = { characters: true, fragments: true, main: true, scenes: true, references: true, vibes: true, eaeFolders: false, eaeDbPath: '' }
const outline = (nodes: TreeNode[]): string =>
  nodes.map((n) => (n.type === 'folder' ? `${n.folder.name}[${outline(n.children)}]` : n.item.name)).join(',')

const backup = {
  _app: 'NAIS3',
  _version: 1,
  mainParams: JSON.stringify({
    prompt: '<hair>, 1girl',
    negativePrompt: 'bad',
    model: 'nai-diffusion-5-full',
    width: 832,
    height: 1216,
    steps: 25,
    cfgScale: 6.5,
    seed: 123,
    ucPreset: 0,
    qualityToggle: true,
    characterPrompts: []
  }),
  tables: {
    character_folders: [
      { id: 1, name: 'Top', sort_order: 0, collapsed: 1, color: null, parent_id: null },
      { id: 2, name: 'Sub', sort_order: 2, collapsed: 0, color: 'teal', parent_id: 1 }
    ],
    character_prompts: [
      { id: 10, name: 'A', prompt: 'girl a', negative_prompt: '', sort_order: 1, enabled: 1, folder_id: 1 },
      { id: 11, name: 'B', prompt: 'girl b', negative_prompt: 'x', sort_order: 0, enabled: 0, folder_id: 2 },
      { id: 12, name: 'Loose', prompt: 'c', negative_prompt: '', sort_order: 5, enabled: 0, folder_id: null }
    ],
    fragment_folders: [{ id: 1, name: 'F', sort_order: 0, collapsed: 0, color: null }],
    fragments: [
      { id: 1, name: 'hair', content: 'red hair\nblue hair', sort_order: 0, folder_id: 1 },
      { id: 2, name: 'taken', content: 'new', sort_order: 1, folder_id: null }
    ],
    scene_presets: [
      { id: 1, name: '일상', sort_order: 1, folder_id: 4, character_ids: null },
      { id: 2, name: '전투', sort_order: 0, folder_id: 4, character_ids: '[11]' }
    ],
    gen_scenes: [
      { id: 1, name: '교실', prompt: 'classroom', negative_prompt: 'chair', width: 832, height: 1216, sort_order: 1, preset_id: 1, reserve_count: 3, char_override: 0, characters_json: null },
      { id: 2, name: '옥상', prompt: 'rooftop', negative_prompt: '', width: 1216, height: 832, sort_order: 0, preset_id: 1, reserve_count: 0, char_override: 1, characters_json: JSON.stringify([{ prompt: 'boy', negativePrompt: '', enabled: true }]) }
    ],
    charref_images: [{ id: 1, name: 'ref', ref_type: 'character', strength: 0.6, fidelity: 0.6, enabled: 0, __image: Buffer.from('png').toString('base64') }],
    prompt_presets: [{ id: 1, name: 'p' }],
    vibe_images: []
  }
}

describe('NAIS3 import', () => {
  it('summarizes and flags fragment name clashes', () => {
    core.fragments.create({ folderId: null, name: 'taken', content: 'mine' })
    const s = summarizeNais3(core, backup)
    expect(s).toMatchObject({ characters: 3, fragments: 2, presets: 2, presetFolders: 1, scenes: 2, reservedScenes: 1, references: 1, hasMain: true })
    expect(s.fragmentConflicts).toEqual(['taken'])
  })

  it('rebuilds trees, main, presets and scenes', async () => {
    core.fragments.create({ folderId: null, name: 'taken', content: 'mine' })
    const r = await importNais3(core, backup, ALL)
    expect(r).toMatchObject({ characters: 3, fragments: 1, presets: 2, scenes: 2, references: 1, mainReplaced: true })
    expect(r.warnings.some((w) => w.includes('taken'))).toBe(true)
    expect(r.warnings.some((w) => w.includes('프롬프트 프리셋'))).toBe(true)

    expect(outline(buildTree(core.trees.character.data()))).toBe('Top[A,Sub[B]],Loose')
    const top = core.trees.character.data().folders.find((f) => f.name === 'Top')!
    expect(top.collapsed).toBe(true)
    expect(core.fragments.byName('taken')!.content).toBe('mine')

    const main = core.workspaces.get('main')
    expect(main.blocks[0]!.text).toBe('<hair>, 1girl')
    expect(main.params).toMatchObject({ model: 'nai-diffusion-5-full', steps: 25, cfgScale: 6.5, seed: null })
    expect(core.characters.getMany(main.characterIds).map((c) => c.name)).toEqual(['A'])

    expect(outline(buildTree(core.trees.scene_preset.data()))).toBe('NAIS3 폴더 4[전투,일상]')
    const daily = core.trees.scene_preset.data().items.find((i) => i.name === '일상')!
    const scenes = core.scenes.scenes(daily.id)
    expect(scenes.map((s) => s.name)).toEqual(['옥상', '교실'])
    expect(scenes[1]).toMatchObject({ prompt: 'classroom', negativePrompt: 'chair', reserved: 3, width: null })
    expect(scenes[0]).toMatchObject({ width: 1216, height: 832, ownCharactersOn: true })
    expect(scenes[0]!.ownCharacters[0]!.prompt).toBe('boy')

    const battle = core.trees.scene_preset.data().items.find((i) => i.name === '전투')!
    const ws = core.workspaces.get(`preset:${battle.id}`)
    expect(core.characters.getMany(ws.characterIds).map((c) => c.name)).toEqual(['B'])
  })

  it('brings in vibes with their folders and values, without encodings', async () => {
    const image = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#0a0' } }).jpeg().toBuffer()
    const vibe = (id: number, name: string, more: object): object => ({ id, name, strength: 0.6, info_extracted: 0.7, encoded: 'AAAA', encoded_ie: 0.7, folder_id: null, sort_order: id, __image: image.toString('base64'), ...more })
    const data = {
      ...backup,
      tables: {
        ...backup.tables,
        vibe_folders: [{ id: 3, name: '화풍', sort_order: 0, parent_id: null }],
        vibe_images: [vibe(1, 'soft', { folder_id: 3, strength: 0.35, info_extracted: 0.8 }), vibe(2, 'loose', { strength: 7 }), vibe(3, 'gone', { __image: null }), vibe(4, 'broken', { __image: 'bm90IGFuIGltYWdl' })]
      }
    }
    expect(summarizeNais3(core, data)).toMatchObject({ vibes: 4, vibeFolders: 1 })
    const r = await importNais3(core, data, ALL)
    expect(r.vibes).toBe(2)
    expect(r.warnings.filter((w) => w.includes('건너뜀') && /gone|broken/.test(w))).toHaveLength(2)
    expect(r.warnings.some((w) => w.includes('인코딩'))).toBe(true)
    expect(outline(buildTree(core.trees.vibe.data()))).toBe('화풍[soft],loose')
    const items = core.vibes.getMany(core.trees.vibe.data().items.map((i) => i.id))
    expect(items.find((i) => i.name === 'soft')).toMatchObject({ strength: 0.35, infoExtracted: 0.8, encoded: [] })
    expect(items.find((i) => i.name === 'loose')!.strength).toBe(1)
    const path = core.vibes.imagePath(items[0]!.id)!
    expect((await sharp(readFileSync(path)).metadata()).format).toBe('png')

    expect((await importNais3(core, data, { ...ALL, vibes: false })).vibes).toBe(0)
  })

  it('leaves everything unchanged when it fails midway', async () => {
    const bad = { ...backup, tables: { ...backup.tables, character_prompts: [{ id: 1, name: 'x', folder_id: null, get prompt(): string { throw new Error('boom') } }] } }
    await expect(importNais3(core, bad, ALL)).rejects.toThrow('boom')
    expect(core.trees.character.data().items).toHaveLength(0)
    expect(core.trees.fragment.data().items).toHaveLength(0)
  })

  it('refuses a file that is not a NAIS3 backup', () => {
    expect(() => summarizeNais3(core, { hello: 1 })).toThrow('NAIS3 백업')
  })

  /** A stand-in for EAE's nais3.db with only the folder table. */
  function fakeEaeDb(folders: [number, number | null, string, number][]): string {
    const file = join(dir, 'eae.db')
    const db = new DatabaseSync(file)
    db.exec('CREATE TABLE scene_preset_folders (id INTEGER PRIMARY KEY, name TEXT, sort_order INTEGER, collapsed INTEGER, color TEXT, parent_id INTEGER)')
    for (const [id, parent, name, order] of folders) {
      db.prepare('INSERT INTO scene_preset_folders VALUES (?, ?, ?, 0, NULL, ?)').run(id, name, order, parent)
    }
    db.close()
    return file
  }
  const hash = (f: string): string => createHash('sha256').update(readFileSync(f)).digest('hex')

  it('restores preset folder names and nesting from the EAE DB without changing it', async () => {
    const eae = fakeEaeDb([
      [1, null, '연재물', 0],
      [4, 1, '1부', 0],
      [5, 1, '빈 폴더', 1]
    ])
    const before = hash(eae)
    expect(checkEaeFolders(backup, eae)).toMatchObject({ ok: true, folders: 3, matched: 1, missing: [] })
    await importNais3(core, backup, { ...ALL, eaeFolders: true, eaeDbPath: eae })
    expect(outline(buildTree(core.trees.scene_preset.data()))).toBe('연재물[1부[전투,일상],빈 폴더[]]')
    expect(hash(eae)).toBe(before)
  })

  it('falls back to numbered folders for numbers the EAE DB lacks', async () => {
    const eae = fakeEaeDb([[1, null, 'Other', 0]])
    expect(checkEaeFolders(backup, eae)).toMatchObject({ ok: true, matched: 0, missing: [4] })
    const r = await importNais3(core, backup, { ...ALL, eaeFolders: true, eaeDbPath: eae })
    expect(outline(buildTree(core.trees.scene_preset.data()))).toBe('Other[],NAIS3 폴더 4[전투,일상]')
    expect(r.warnings.some((w) => w.includes('없는 폴더 번호 4'))).toBe(true)
  })

  it('reports a missing EAE file and changes nothing on import', async () => {
    expect(checkEaeFolders(backup, join(dir, 'nope.db'))).toMatchObject({ ok: false })
    await expect(importNais3(core, backup, { ...ALL, eaeFolders: true, eaeDbPath: join(dir, 'nope.db') })).rejects.toThrow('찾지 못했습니다')
    expect(core.trees.character.data().items).toHaveLength(0)
  })

  // Local check against the real backup the user placed in the repo. Skipped elsewhere.
  const REAL = join(__dirname, '..', 'feature-inventory', 'NAIS3-backup-2026-11-27.json')
  it.skipIf(!existsSync(REAL))('imports the real backup quickly', async () => {
    const data = JSON.parse(readFileSync(REAL, 'utf8'))
    const t = Date.now()
    const r = await importNais3(core, data, ALL)
    const ms = Date.now() - t
    expect(r.scenes).toBe(data.tables.gen_scenes.length)
    expect(r.characters).toBe(data.tables.character_prompts.length)
    expect(ms).toBeLessThan(15000)
    // Renaming a preset folder must stay fast with thousands of scenes and no image folders yet.
    const f = core.trees.scene_preset.data().folders[0]!
    const t2 = Date.now()
    core.changeTree('scene_preset', () => core.trees.scene_preset.updateFolder(f.id, { name: 'renamed' }))
    expect(Date.now() - t2).toBeLessThan(2000)
    console.log(`[real backup] ${ms} ms`, JSON.stringify({ ...r, warnings: r.warnings.length }))
    // The limits above are the test. Reading the file and setting up also take a few seconds.
  }, 30_000)

  // Local check against the user's installed NAIS3 EAE (read-only). Skipped elsewhere.
  const EAE = process.env['APPDATA'] ? join(process.env['APPDATA'], 'NAIS3 EAE', 'nais3.db') : ''
  it.skipIf(!existsSync(REAL) || !EAE || !existsSync(EAE))('matches every preset folder of the real backup in the real EAE DB', async () => {
    const data = JSON.parse(readFileSync(REAL, 'utf8'))
    const check = checkEaeFolders(data, EAE)
    expect(check.ok).toBe(true)
    expect(check.missing).toEqual([])
    const r = await importNais3(core, data, { ...ALL, eaeFolders: true, eaeDbPath: EAE })
    expect(r.presets).toBe(data.tables.scene_presets.length)
    expect(core.trees.scene_preset.data().folders.some((f) => f.name.startsWith('NAIS3 폴더'))).toBe(false)
    console.log(`[real EAE] folders ${check.folders}, matched ${check.matched}`)
  })
})
