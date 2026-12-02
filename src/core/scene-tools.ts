import { existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import JSZip from 'jszip'
import type { Core } from './core'
import { transaction } from './db'
import { encodeImage, formatOf } from './image-io'
import { presetKey } from './scenes'
import { TreeError } from './tree-repo'
import { sanitizeOwnCharacters, type Scene } from '@shared/scenes'
import { sanitizeWorkspace } from '@shared/workspace'

/** Preset export file: the preset's workspace, its characters by value, and its scenes. */
export interface PresetExport {
  format: 'babuforge-preset'
  version: 1
  name: string
  workspace: unknown
  characters: { id: number; name: string; prompt: string; negativePrompt: string }[]
  scenes: Omit<Scene, 'id' | 'presetId' | 'reserved'>[]
}

export function exportPreset(core: Core, presetId: number): PresetExport {
  const preset = core.scenes.preset(presetId)
  if (!preset) throw new TreeError('프리셋을 찾을 수 없습니다')
  const ws = core.workspaces.get(presetKey(presetId))
  return {
    format: 'babuforge-preset',
    version: 1,
    name: preset.name,
    workspace: ws,
    characters: core.characters.getMany(ws.characterIds).map((c) => ({ id: c.id, name: c.name, prompt: c.prompt, negativePrompt: c.negativePrompt })),
    scenes: core.scenes.scenes(presetId).map(({ id: _i, presetId: _p, reserved: _r, ...s }) => s)
  }
}

const IMPORT_FOLDER = '가져온 캐릭터'

/**
 * How a preset file comes in: a new preset, over the open one (its prompt, parameters and scene
 * list become the file's), or its scenes added after the open one's.
 */
export type ImportMode = { mode: 'new'; folderId: number | null } | { mode: 'replace' | 'append'; presetId: number }

type ImportedScene = PresetExport['scenes'][number]

const sceneFields = (s: Partial<ImportedScene>): Omit<ImportedScene, 'name'> => ({
  prompt: typeof s.prompt === 'string' ? s.prompt : '',
  negativePrompt: typeof s.negativePrompt === 'string' ? s.negativePrompt : '',
  width: typeof s.width === 'number' ? s.width : null,
  height: typeof s.height === 'number' ? s.height : null,
  ownCharactersOn: s.ownCharactersOn === true,
  ownCharacters: sanitizeOwnCharacters(s.ownCharacters)
})

/**
 * Brings in a preset file. Characters reuse a library card with the same name and prompt,
 * otherwise a card is made in "가져온 캐릭터". A new preset's name gets " 2" etc. if taken.
 * Replacing keeps the images of scenes whose name matches (only their settings change); scenes
 * not in the file leave the list, their image files stay on disk. Returns the preset id.
 */
export function importPreset(core: Core, data: unknown, target: ImportMode | number | null): number {
  const into: ImportMode = target === null || typeof target === 'number' ? { mode: 'new', folderId: target } : target
  const d = data as Partial<PresetExport>
  if (!d || d.format !== 'babuforge-preset' || !Array.isArray(d.scenes)) throw new TreeError('BABUForge 프리셋 파일이 아닙니다')
  if (into.mode !== 'new' && !core.scenes.preset(into.presetId)) throw new TreeError('프리셋을 찾을 수 없습니다')
  return transaction(core.db, () => {
    const idMap = new Map<number, number>()
    const chars = Array.isArray(d.characters) ? d.characters : []
    let folder: number | null = null
    for (const c of chars) {
      const existing = core.trees.character
        .data()
        .items.map((i) => core.characters.get(i.id))
        .find((x) => x && x.name === c.name && x.prompt === c.prompt && x.negativePrompt === c.negativePrompt)
      if (existing) {
        idMap.set(c.id, existing.id)
        continue
      }
      if (folder === null) {
        const tree = core.trees.character.data()
        folder = tree.folders.find((f) => f.parentId === null && f.name === IMPORT_FOLDER)?.id ?? core.trees.character.createFolder(null, IMPORT_FOLDER).id
      }
      idMap.set(c.id, core.characters.create({ folderId: folder, name: c.name, prompt: c.prompt, negativePrompt: c.negativePrompt }).id)
    }
    const ws = sanitizeWorkspace(d.workspace)
    ws.characterIds = ws.characterIds.map((id) => idMap.get(id)).filter((x): x is number => x !== undefined)
    const incoming = (d.scenes ?? []) as Partial<ImportedScene>[]
    const nameOf = (s: Partial<ImportedScene>): string => (typeof s.name === 'string' ? s.name : '')

    if (into.mode === 'replace') {
      const presetId = into.presetId
      core.workspaces.put(presetKey(presetId), ws)
      const existing = new Map(core.scenes.scenes(presetId).map((s) => [s.name.trim().toLowerCase(), s]))
      const order: number[] = []
      for (const s of incoming) {
        const same = existing.get(nameOf(s).trim().toLowerCase())
        if (same) {
          existing.delete(same.name.trim().toLowerCase())
          core.scenes.updateScene(same.id, sceneFields(s))
          order.push(same.id)
        } else {
          const created = core.scenes.createScene(presetId, nameOf(s))
          core.scenes.updateScene(created.id, sceneFields(s))
          order.push(created.id)
        }
      }
      for (const left of existing.values()) {
        core.queue.cancelScene(left.id)
        core.scenes.deleteScene(left.id)
      }
      // The file's order.
      for (const id of order) core.scenes.moveScene(id, null)
      return presetId
    }

    const presetId = into.mode === 'new' ? core.scenes.createPreset(into.folderId, typeof d.name === 'string' ? d.name : '가져온 프리셋', ws).id : into.presetId
    for (const s of incoming) {
      const created = core.scenes.createScene(presetId, nameOf(s))
      core.scenes.updateScene(created.id, sceneFields(s))
    }
    return presetId
  })
}

/**
 * Zip of each scene's favorite images, or its newest image when it has no favorite.
 * Files are named after the scene; several favorites get "_2", "_3".
 */
export async function zipSceneImages(core: Core, sceneIds: number[]): Promise<{ data: Buffer; count: number }> {
  const zip = new JSZip()
  const taken = new Set<string>()
  const pending: { name: string; path: string }[] = []
  let count = 0
  for (const id of sceneIds) {
    const scene = core.scenes.scene(id)
    if (!scene) continue
    const all = core.images.forScene(id)
    const favs = all.filter((i) => i.favorite)
    const pick = favs.length ? favs : all.slice(0, 1)
    pick.forEach((img, n) => {
      if (!existsSync(img.path)) return
      const ext = extname(img.path) || '.png'
      let name = `${scene.name.replace(/[<>:"/\\|?*]/g, '_')}${n ? `_${n + 1}` : ''}${ext}`
      for (let k = 2; taken.has(name.toLowerCase()); k++) name = `${basename(name, ext)}_${k}${ext}`
      taken.add(name.toLowerCase())
      zip.file(name, readFileSync(img.path))
      if (!core.settings.get().exportKeepMeta) pending.push({ name, path: img.path })
      count++
    })
  }
  if (!count) throw new TreeError('담을 이미지가 없습니다')
  for (const p of pending) {
    const fmt = formatOf(p.path)
    if (fmt) zip.file(p.name, await encodeImage(readFileSync(p.path), { format: fmt, quality: 95, keepMeta: false }))
  }
  return { data: await zip.generateAsync({ type: 'nodebuffer', compression: 'STORE' }), count }
}

/** Recycle bin on the desktop; without one, a trash folder inside the app data. Never a hard delete. */
export async function trashFile(core: Core, path: string): Promise<void> {
  if (!existsSync(path)) return
  if (core.desktop) return core.desktop.trash(path)
  const dir = join(core.dataDir, 'trash')
  mkdirSync(dir, { recursive: true })
  renameSync(path, join(dir, `${Date.now()}_${basename(path)}`))
}

export type BulkAction = 'clear-favorites' | 'delete-unfavorited' | 'delete-all'

/**
 * Image clean-up over selected scenes. Deleted files can be undone for a short while (`undo` is
 * the batch), then go to the recycle bin.
 */
export async function bulkImages(core: Core, sceneIds: number[], action: BulkAction): Promise<{ count: number; undo?: string }> {
  let n = 0
  const doomedPaths: string[] = []
  for (const id of sceneIds) {
    const imgs = core.images.forScene(id)
    if (action === 'clear-favorites') {
      for (const img of imgs.filter((i) => i.favorite)) {
        core.images.setFavorite(img.id, false)
        n++
      }
      continue
    }
    const doomed = action === 'delete-all' ? imgs : imgs.filter((i) => !i.favorite)
    doomedPaths.push(...doomed.map((img) => img.path))
  }
  if (!doomedPaths.length) return { count: n }
  const r = await core.undo.hold(doomedPaths)
  return { count: n + r.count, ...(r.batch ? { undo: r.batch } : {}) }
}
