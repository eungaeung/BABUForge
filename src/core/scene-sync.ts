import { existsSync, readdirSync, readFileSync, statSync, watch, type FSWatcher } from 'node:fs'
import { basename, extname, join } from 'node:path'
import type { Core } from './core'
import { transaction } from './db'
import { imageSize, readImageText } from './image-io'
import { parseNaiMetadata } from '@shared/nai/metadata'

/**
 * Keeps a preset's scenes in step with what is on disk:
 * - an image file in a scene folder that the app does not know → added to that scene
 * - a known image whose file is gone → removed from the app
 * - a file moved by hand from one scene folder to another → follows the move (favorite kept)
 */

const IMAGE_EXT = new Set(['.png', '.webp', '.jpg', '.jpeg'])

export interface SyncResult {
  added: number
  removed: number
  moved: number
}

export async function syncPreset(core: Core, presetId: number): Promise<SyncResult> {
  const scenes = core.scenes.scenes(presetId)
  const result: SyncResult = { added: 0, removed: 0, moved: 0 }
  const norm = (p: string): string => p.replace(/\//g, '\\').toLowerCase()

  // What the app knows vs what the folders hold.
  const known = new Map<string, { id: number; sceneId: number }>()
  for (const s of scenes) for (const img of core.images.forScene(s.id)) known.set(norm(img.path), { id: img.id, sceneId: s.id })
  const onDisk = new Map<string, { path: string; sceneId: number }>()
  for (const s of scenes) {
    const dir = core.scenes.dirOf(s.id)
    if (!existsSync(dir)) continue
    for (const name of readdirSync(dir)) {
      if (!IMAGE_EXT.has(extname(name).toLowerCase())) continue
      const path = join(dir, name)
      try {
        if (!statSync(path).isFile()) continue
      } catch {
        continue
      }
      onDisk.set(norm(path), { path, sceneId: s.id })
    }
  }

  const missing = [...known.entries()].filter(([p]) => !onDisk.has(p))
  const fresh = [...onDisk.entries()].filter(([p]) => !known.has(p))
  // A missing file with the same name and size as a new one was moved by hand.
  const byName = new Map(missing.map(([p, v]) => [basename(p), { ...v, path: p }]))

  const info = new Map<string, { meta: ReturnType<typeof parseNaiMetadata> | null; size: { width: number; height: number } }>()
  for (const [, f] of fresh) {
    try {
      const data = readFileSync(f.path)
      info.set(f.path, { meta: parseNaiMetadata(await readImageText(data)), size: await imageSize(data) })
    } catch {
      info.set(f.path, { meta: null, size: { width: 0, height: 0 } })
    }
  }

  transaction(core.db, () => {
    const setPath = core.db.prepare('UPDATE images SET path = ?, scene_id = ? WHERE id = ?')
    const usedMissing = new Set<number>()
    for (const [, f] of fresh) {
      const twin = byName.get(basename(norm(f.path)))
      if (twin && !usedMissing.has(twin.id)) {
        setPath.run(f.path, f.sceneId, twin.id)
        usedMissing.add(twin.id)
        result.moved++
        continue
      }
      const { meta, size } = info.get(f.path) ?? { meta: null, size: { width: 0, height: 0 } }
      let created = Date.now()
      try {
        created = statSync(f.path).mtimeMs
      } catch {
        // keep now
      }
      core.images.insert({
        path: f.path,
        source: 'scene',
        createdAt: Math.round(created),
        model: meta?.model ?? null,
        seed: meta?.seed ?? null,
        width: meta?.width ?? size.width,
        height: meta?.height ?? size.height,
        params: null,
        sceneId: f.sceneId
      })
      result.added++
    }
    for (const [, m] of missing) {
      if (usedMissing.has(m.id)) continue
      core.images.remove(m.id)
      result.removed++
    }
  })
  return result
}

/**
 * Watches the open preset's folder and syncs a moment after files stop changing.
 * One preset at a time; opening another replaces the watch.
 */
export class PresetWatcher {
  private watcher: FSWatcher | null = null
  private presetId: number | null = null
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly core: Core,
    private readonly onSynced: (presetId: number, r: SyncResult) => void
  ) {}

  watch(presetId: number | null): void {
    this.stop()
    if (presetId === null) return
    const dir = this.core.scenes.paths().get(`p:${presetId}`)
    if (!dir || !existsSync(dir)) return
    this.presetId = presetId
    try {
      this.watcher = watch(dir, { recursive: true }, () => this.schedule())
      this.watcher.on('error', () => this.stop())
    } catch {
      this.watcher = null
    }
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      const id = this.presetId
      if (id === null) return
      syncPreset(this.core, id).then(
        (r) => {
          if (r.added || r.removed || r.moved) this.onSynced(id, r)
        },
        () => {
          // The preset may have been deleted meanwhile.
        }
      )
    }, 1000)
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.watcher?.close()
    this.watcher = null
    this.presetId = null
  }
}
