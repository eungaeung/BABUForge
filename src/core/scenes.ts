import { existsSync, mkdirSync, readdirSync, renameSync, rmdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { transaction, type Db } from './db'
import type { TreeRepo } from './tree-repo'
import { TreeError } from './tree-repo'
import type { ImagesRepo } from './images-repo'
import type { WorkspaceRepo } from './workspace'
import { computeScenePaths } from './scene-paths'
import { safeDirName, sanitizeOwnCharacters, type OwnCharacter, type Scene, type ScenePreset } from '@shared/scenes'
import { fitResolution } from '@shared/nai/resolution'

interface SceneRow {
  id: number
  preset_id: number
  sort_key: number
  name: string
  prompt: string
  negative_prompt: string
  width: number | null
  height: number | null
  own_chars_on: number
  own_chars: string
  reserved: number
  dir: string | null
}

const toScene = (r: SceneRow): Scene => {
  let own: OwnCharacter[] = []
  try {
    own = sanitizeOwnCharacters(JSON.parse(r.own_chars))
  } catch {
    // Damaged JSON: start empty.
  }
  return {
    id: r.id,
    presetId: r.preset_id,
    name: r.name,
    prompt: r.prompt,
    negativePrompt: r.negative_prompt,
    width: r.width,
    height: r.height,
    ownCharactersOn: r.own_chars_on === 1,
    ownCharacters: own,
    reserved: r.reserved
  }
}

const SCENE_COLS = 'id, preset_id, sort_key, name, prompt, negative_prompt, width, height, own_chars_on, own_chars, reserved, dir'

export const presetKey = (id: number): string => `preset:${id}`

/**
 * Scene presets (items of the scene_preset tree) and their scenes.
 * Scene images live in `<root>/<folders…>/<preset>/<scene>/`. When the tree or a name changes,
 * `relocate()` moves the folders on disk to match and rewrites stored image paths.
 */
export class ScenesRepo {
  constructor(
    private readonly db: Db,
    private readonly tree: TreeRepo,
    private readonly images: ImagesRepo,
    private readonly workspaces: WorkspaceRepo,
    private readonly root: () => string
  ) {}

  private tx<T>(fn: () => T): T {
    return transaction(this.db, fn)
  }

  // ---------- presets ----------

  preset(id: number): ScenePreset | null {
    const r = this.db.prepare('SELECT id, folder_id, name FROM scene_presets WHERE id = ?').get(id) as
      | { id: number; folder_id: number | null; name: string }
      | undefined
    return r ? { id: r.id, folderId: r.folder_id, name: r.name } : null
  }

  /** New presets start from a copy of `fromWorkspace` (normally the Main prompt). */
  createPreset(folderId: number | null, name: string, fromWorkspace: unknown): ScenePreset {
    if (folderId !== null && !this.tree.folder(folderId)) throw new TreeError('폴더를 찾을 수 없습니다')
    const now = Date.now()
    const id = Number(
      this.db
        .prepare('INSERT INTO scene_presets (folder_id, sort_key, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
        .run(folderId, this.tree.nextKey(folderId), this.tree.freeName(folderId, name.trim() || '새 프리셋'), now, now).lastInsertRowid
    )
    this.workspaces.put(presetKey(id), fromWorkspace)
    return this.preset(id)!
  }

  renamePreset(id: number, name: string): ScenePreset {
    const clean = name.trim()
    if (!clean) throw new TreeError('프리셋 이름이 비었습니다')
    const cur = this.preset(id)
    if (!cur) throw new TreeError('프리셋을 찾을 수 없습니다')
    this.tree.assertNameFree(cur.folderId, clean, { type: 'item', id })
    this.db.prepare('UPDATE scene_presets SET name = ?, updated_at = ? WHERE id = ?').run(clean, Date.now(), id)
    return this.preset(id)!
  }

  /** Removes the preset and its scenes from the app. Image files stay on disk. */
  deletePreset(id: number): void {
    const p = this.preset(id)
    if (!p) return
    this.tx(() => {
      this.db.prepare('DELETE FROM scenes WHERE preset_id = ?').run(id)
      this.db.prepare('DELETE FROM scene_presets WHERE id = ?').run(id)
      this.db.prepare('DELETE FROM workspaces WHERE key = ?').run(presetKey(id))
      this.tree.compact(p.folderId)
    })
  }

  // ---------- scenes ----------

  scene(id: number): Scene | null {
    const r = this.db.prepare(`SELECT ${SCENE_COLS} FROM scenes WHERE id = ?`).get(id) as SceneRow | undefined
    return r ? toScene(r) : null
  }

  scenes(presetId: number): Scene[] {
    return (
      this.db.prepare(`SELECT ${SCENE_COLS} FROM scenes WHERE preset_id = ? ORDER BY sort_key, id`).all(presetId) as unknown as SceneRow[]
    ).map(toScene)
  }

  private renumber(presetId: number, ids: number[]): void {
    const set = this.db.prepare('UPDATE scenes SET sort_key = ? WHERE id = ?')
    ids.forEach((id, i) => set.run(i, id))
  }

  /** Adds a scene at the end, or right after `afterId`. */
  createScene(presetId: number, name: string, afterId?: number, copyFrom?: Scene): Scene {
    if (!this.preset(presetId)) throw new TreeError('프리셋을 찾을 수 없습니다')
    return this.tx(() => {
      const now = Date.now()
      const src = copyFrom
      const id = Number(
        this.db
          .prepare(
            `INSERT INTO scenes (preset_id, sort_key, name, prompt, negative_prompt, width, height, own_chars_on, own_chars, created_at, updated_at)
             VALUES (?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            presetId,
            this.uniqueSceneName(presetId, name),
            src?.prompt ?? '',
            src?.negativePrompt ?? '',
            src?.width ?? null,
            src?.height ?? null,
            src?.ownCharactersOn ? 1 : 0,
            JSON.stringify(src?.ownCharacters ?? []),
            now,
            now
          ).lastInsertRowid
      )
      const order = this.scenes(presetId)
        .map((s) => s.id)
        .filter((x) => x !== id)
      const at = afterId === undefined ? order.length : order.indexOf(afterId) + 1
      order.splice(at <= 0 && afterId !== undefined ? order.length : at, 0, id)
      this.renumber(presetId, order)
      return this.scene(id)!
    })
  }

  duplicateScene(id: number): Scene {
    const s = this.scene(id)
    if (!s) throw new TreeError('씬을 찾을 수 없습니다')
    return this.createScene(s.presetId, `${s.name} 복사본`, id, s)
  }

  updateScene(id: number, patch: Partial<Omit<Scene, 'id' | 'presetId' | 'reserved'>>): Scene {
    const cur = this.scene(id)
    if (!cur) throw new TreeError('씬을 찾을 수 없습니다')
    const next = { ...cur, ...patch }
    if (patch.name !== undefined && patch.name.trim() && patch.name.trim() !== cur.name) this.assertSceneNameFree(cur.presetId, patch.name, id)
    const size =
      next.width && next.height ? fitResolution(next.width, next.height) : { width: null as number | null, height: null as number | null }
    this.db
      .prepare(
        `UPDATE scenes SET name = ?, prompt = ?, negative_prompt = ?, width = ?, height = ?, own_chars_on = ?, own_chars = ?, updated_at = ? WHERE id = ?`
      )
      .run(
        next.name.trim() || cur.name,
        next.prompt,
        next.negativePrompt,
        size.width,
        size.height,
        next.ownCharactersOn ? 1 : 0,
        JSON.stringify(sanitizeOwnCharacters(next.ownCharacters)),
        Date.now(),
        id
      )
    return this.scene(id)!
  }

  /** Moves a scene to sit before `beforeId` (or last when null) within its preset. */
  moveScene(id: number, beforeId: number | null): void {
    const s = this.scene(id)
    if (!s) return
    const order = this.scenes(s.presetId)
      .map((x) => x.id)
      .filter((x) => x !== id)
    const at = beforeId === null ? order.length : Math.max(0, order.indexOf(beforeId))
    order.splice(at, 0, id)
    this.renumber(s.presetId, order)
  }

  /** Removes the scene from the app. Its image files stay on disk. */
  deleteScene(id: number): void {
    this.db.prepare('DELETE FROM scenes WHERE id = ?').run(id)
  }

  reserve(id: number, delta: number): Scene | null {
    this.db.prepare('UPDATE scenes SET reserved = MAX(0, MIN(9999, reserved + ?)) WHERE id = ?').run(Math.trunc(delta), id)
    return this.scene(id)
  }

  reserveMany(ids: number[], delta: number): void {
    const stmt = this.db.prepare('UPDATE scenes SET reserved = MAX(0, MIN(9999, reserved + ?)) WHERE id = ?')
    this.tx(() => ids.forEach((id) => stmt.run(Math.trunc(delta), id)))
  }

  /** Sets the reservation of every scene to `count`. */
  setReservations(ids: number[], count: number): void {
    const stmt = this.db.prepare('UPDATE scenes SET reserved = ? WHERE id = ?')
    const n = Math.max(0, Math.min(9999, Math.trunc(count)))
    this.tx(() => ids.forEach((id) => stmt.run(n, id)))
  }

  /**
   * Moves a scene to the end of another preset. Run inside `withPaths` so its folder (and the
   * images in it) moves along. The name gets " 2" etc. if the other preset already has it.
   */
  moveToPreset(id: number, presetId: number): Scene {
    const s = this.scene(id)
    if (!s) throw new TreeError('씬을 찾을 수 없습니다')
    if (!this.preset(presetId)) throw new TreeError('프리셋을 찾을 수 없습니다')
    if (s.presetId === presetId) return s
    return this.tx(() => {
      const name = this.uniqueSceneName(presetId, s.name)
      const last = this.db.prepare('SELECT MAX(sort_key) AS k FROM scenes WHERE preset_id = ?').get(presetId) as { k: number | null }
      this.db.prepare('UPDATE scenes SET preset_id = ?, name = ?, sort_key = ?, updated_at = ? WHERE id = ?').run(presetId, name, (last.k ?? -1) + 1, Date.now(), id)
      this.renumber(s.presetId, this.scenes(s.presetId).map((x) => x.id))
      return this.scene(id)!
    })
  }

  clearReservations(ids: number[]): void {
    const stmt = this.db.prepare('UPDATE scenes SET reserved = 0 WHERE id = ?')
    this.tx(() => ids.forEach((id) => stmt.run(id)))
  }

  // ---------- folders on disk ----------

  /** Where every folder, preset and scene of the tree belongs on disk right now. */
  paths(): Map<string, string> {
    return this.pathsAt(this.root())
  }

  /** The same, under another save root (for changing the scene save folder). */
  pathsAt(root: string): Map<string, string> {
    const scenes = this.db.prepare('SELECT id, preset_id, name FROM scenes').all() as { id: number; preset_id: number; name: string }[]
    return computeScenePaths(root, this.tree.data(), scenes)
  }

  /** Folder the scene's images should be in, from the current tree and names. */
  desiredDir(sceneId: number): string {
    const p = this.paths().get(`s:${sceneId}`)
    if (!p) throw new TreeError('씬을 찾을 수 없습니다')
    return p
  }

  /** Current folder of the scene's images. Created if it does not exist yet. */
  dirOf(sceneId: number): string {
    const row = this.db.prepare('SELECT dir FROM scenes WHERE id = ?').get(sceneId) as { dir: string | null } | undefined
    const dir = row?.dir ?? this.desiredDir(sceneId)
    if (!row?.dir) this.db.prepare('UPDATE scenes SET dir = ? WHERE id = ?').run(dir, sceneId)
    mkdirSync(dir, { recursive: true })
    return dir
  }

  /** Every folder, preset and scene gets its directory as soon as it exists. */
  ensureDirs(paths = this.paths()): void {
    const missing = this.db.prepare('SELECT id FROM scenes WHERE dir IS NULL').all() as { id: number }[]
    const set = this.db.prepare('UPDATE scenes SET dir = ? WHERE id = ?')
    this.tx(() => {
      for (const r of missing) {
        const p = paths.get(`s:${r.id}`)
        if (p) set.run(p, r.id)
      }
    })
    // A scene that stays in a folder under an older save root gets no empty twin under this one.
    const elsewhere = new Set(
      (this.db.prepare('SELECT id, dir FROM scenes WHERE dir IS NOT NULL').all() as { id: number; dir: string }[])
        .filter((r) => paths.get(`s:${r.id}`)?.toLowerCase() !== r.dir.toLowerCase())
        .map((r) => `s:${r.id}`)
    )
    for (const [key, p] of paths) {
      if (elsewhere.has(key)) continue
      try {
        mkdirSync(p, { recursive: true })
      } catch {
        // A path that cannot be made (permissions, odd drive) is reported when an image is saved.
      }
    }
  }

  /**
   * Runs a change to the tree or to names, then moves folders on disk to match. Only the highest
   * folder that changed is renamed (renaming "연재물" moves one directory, not every scene inside).
   * All moves succeed or are undone in reverse. Returns the change's result and an error message
   * if the disk could not follow.
   */
  withPaths<T>(fn: () => T): { result: T; error: string | null } {
    const before = this.paths()
    const result = fn()
    return { result, error: this.finishChange(before) }
  }

  /** Second half of `withPaths` for callers that take the snapshot themselves. */
  finishChange(before: Map<string, string>): string | null {
    const after = this.paths()
    const error = this.move(before, after)
    this.ensureDirs(after)
    return error
  }

  private move(before: Map<string, string>, after: Map<string, string>): string | null {
    const sep = /[\\/]/
    const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()
    const sceneDirs = new Map(
      (this.db.prepare('SELECT id, dir FROM scenes WHERE dir IS NOT NULL').all() as { id: number; dir: string }[]).map((r) => [
        `s:${r.id}`,
        r.dir
      ])
    )
    const changed = [...after.entries()]
      .filter(([k, to]) => {
        const from = before.get(k)
        if (!from || from === to) return false
        // A scene stored somewhere else (an older save root) stays there.
        const stored = sceneDirs.get(k)
        return !(stored && !same(stored, from))
      })
      .map(([k, to]) => ({ key: k, from: before.get(k)!, to }))
      .sort((a, b) => a.from.split(sep).length - b.from.split(sep).length)

    const moved: { from: string; to: string }[] = []
    try {
      for (const c of changed) {
        // Already carried along by a parent that moved.
        const viaParent = moved.some((m) => c.from.toLowerCase().startsWith(m.from.toLowerCase() + '\\') || c.from.toLowerCase().startsWith(m.from.toLowerCase() + '/'))
        if (viaParent) continue
        if (!existsSync(c.from)) continue
        if (existsSync(c.to) && !same(c.from, c.to)) throw new Error(`이미 같은 이름의 폴더가 있습니다: ${c.to}`)
        mkdirSync(dirname(c.to), { recursive: true })
        renameSync(c.from, c.to)
        moved.push({ from: c.from, to: c.to })
      }
    } catch (err) {
      for (const m of moved.reverse()) {
        try {
          renameSync(m.to, m.from)
        } catch {
          // Best effort; the message below tells the user.
        }
      }
      return `폴더를 옮기지 못해 되돌렸습니다: ${(err as Error).message}`
    }

    this.tx(() => {
      const set = this.db.prepare('UPDATE scenes SET dir = ? WHERE id = ?')
      for (const c of changed) {
        if (!c.key.startsWith('s:')) continue
        const id = Number(c.key.slice(2))
        set.run(c.to, id)
        this.images.movePrefix(id, c.from, c.to)
      }
    })
    for (const m of moved) removeEmptyParents(dirname(m.from), this.root())
    return null
  }

  // ---------- unique names ----------

  /** "새 씬", "새 씬 2", … — the first name no other scene of the preset uses. */
  uniqueSceneName(presetId: number, base: string, selfId?: number): string {
    const taken = new Set(
      (this.db.prepare('SELECT id, name FROM scenes WHERE preset_id = ?').all(presetId) as { id: number; name: string }[])
        .filter((r) => r.id !== selfId)
        .map((r) => safeDirName(r.name).toLowerCase())
    )
    const clean = base.trim() || '새 씬'
    if (!taken.has(safeDirName(clean).toLowerCase())) return clean
    for (let i = 2; ; i++) if (!taken.has(safeDirName(`${clean} ${i}`).toLowerCase())) return `${clean} ${i}`
  }

  private assertSceneNameFree(presetId: number, name: string, selfId: number): void {
    if (this.uniqueSceneName(presetId, name, selfId) !== name.trim()) {
      throw new TreeError(`이 프리셋에 같은 이름의 씬이 이미 있습니다: ${name.trim()}`)
    }
  }
}

/** Deletes now-empty folders left behind, up to (not including) the root. */
function removeEmptyParents(dir: string, root: string): void {
  let cur = dir
  const stop = root.replace(/[\\/]+$/, '').toLowerCase()
  while (cur.toLowerCase().startsWith(stop) && cur.toLowerCase() !== stop) {
    try {
      if (readdirSync(cur).length > 0) return
      rmdirSync(cur)
    } catch {
      return
    }
    cur = dirname(cur)
  }
}
