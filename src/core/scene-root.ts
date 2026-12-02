import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmdirSync, rmSync, statSync } from 'node:fs'
import { dirname, extname, join, relative, resolve } from 'node:path'
import { transaction, type Db } from './db'
import type { ScenesRepo } from './scenes'

/**
 * Changing the scene save folder ("씬 저장 폴더").
 *
 * Each scene remembers the folder its images are in, so a new setting alone only affects scenes
 * made afterwards. Here the existing scenes can follow: their folders move to the same place under
 * the new root. The new root may already hold a scene folder tree, for example one another program
 * filled with the same `<folders…>/<preset>/<scene>` layout. A scene whose folder already exists
 * there is merged into it: its files move in, nothing there is overwritten (a clashing name gets a
 * number), and the images already there are added to the scene by the preset sync afterwards.
 */

const IMAGE_EXT = new Set(['.png', '.webp', '.jpg', '.jpeg'])

export interface SceneRootPreview {
  /** The folder scene images go to after the change (the default when the setting is empty). */
  root: string
  scenes: number
  /** Scenes whose stored folder is not where they belong under the new root. */
  elsewhere: number
  /** Image files in those folders. */
  filesToMove: number
  /** Scenes whose folder already exists under the new root. */
  existingFolders: number
  /** Image files in those existing folders that the app does not know yet. */
  existingImages: number
}

export interface SceneRootResult {
  moved: number
  merged: number
  files: number
  failed: string[]
}

const same = (a: string, b: string): boolean => resolve(a).toLowerCase() === resolve(b).toLowerCase()

const imageFiles = (dir: string): string[] => {
  try {
    return readdirSync(dir).filter((n) => IMAGE_EXT.has(extname(n).toLowerCase()))
  } catch {
    return []
  }
}

/** Where `root` (the setting) points: the default folder when it is empty. */
export function effectiveSceneRoot(setting: string, defaultRoot: string): string {
  return setting.trim() || defaultRoot
}

/** Counts for the confirmation dialog. Reads folders only. */
export function previewSceneRoot(db: Db, scenes: ScenesRepo, root: string): SceneRootPreview {
  const target = scenes.pathsAt(root)
  const rows = db.prepare('SELECT id, dir FROM scenes').all() as { id: number; dir: string | null }[]
  const known = db.prepare('SELECT 1 FROM images WHERE lower(path) = lower(?) LIMIT 1')
  const out: SceneRootPreview = { root, scenes: rows.length, elsewhere: 0, filesToMove: 0, existingFolders: 0, existingImages: 0 }
  for (const r of rows) {
    const to = target.get(`s:${r.id}`)
    if (!to) continue
    if (r.dir && !same(r.dir, to)) {
      out.elsewhere++
      out.filesToMove += imageFiles(r.dir).length
    }
    if (existsSync(to)) {
      out.existingFolders++
      out.existingImages += imageFiles(to).filter((n) => !known.get(join(to, n))).length
    }
  }
  return out
}

/**
 * Moves every scene's folder under `root` (see the file comment). Scenes are handled one by one:
 * a scene that cannot move is undone and keeps its old folder, and its name is reported.
 * `oldRoot` is the folder used before; folders it leaves empty are removed.
 */
export function moveScenesToRoot(db: Db, scenes: ScenesRepo, root: string, oldRoot: string): SceneRootResult {
  const target = scenes.pathsAt(root)
  const rows = db.prepare('SELECT id, name, dir FROM scenes').all() as { id: number; name: string; dir: string | null }[]
  const setDir = db.prepare('UPDATE scenes SET dir = ? WHERE id = ?')
  const result: SceneRootResult = { moved: 0, merged: 0, files: 0, failed: [] }
  const left: { from: string; rel: string }[] = []

  for (const r of rows) {
    const to = target.get(`s:${r.id}`)
    if (!to) continue
    if (!r.dir) {
      setDir.run(to, r.id)
      continue
    }
    if (same(r.dir, to)) continue
    const from = r.dir
    try {
      if (!existsSync(from)) {
        // Nothing on disk to carry; records follow in case the files were moved by hand.
        transaction(db, () => {
          setDir.run(to, r.id)
          repointPrefix(db, from, to)
        })
      } else if (!existsSync(to)) {
        mkdirSync(dirname(to), { recursive: true })
        moveEntry(from, to)
        result.files += imageFiles(to).length
        transaction(db, () => {
          setDir.run(to, r.id)
          repointPrefix(db, from, to)
        })
        result.moved++
      } else {
        result.files += mergeInto(db, from, to)
        setDir.run(to, r.id)
        result.merged++
      }
      left.push({ from, rel: relative(root, to) })
    } catch (err) {
      result.failed.push(`${r.name}: ${(err as Error).message}`)
    }
  }

  // Folders left empty: each moved scene's parents, then the old tree (presets without scenes).
  // Every root a moved scene came from, plus the previous setting, loses its empty tree folders
  // (presets without scenes included). Only empty folders are removed; the roots themselves stay.
  const oldRoots = new Map<string, string>([[resolve(oldRoot).toLowerCase(), oldRoot]])
  for (const l of left) {
    const top = ancestorOf(l.from, l.rel)
    removeEmptyUpTo(l.from, top)
    oldRoots.set(resolve(top).toLowerCase(), top)
  }
  for (const old of oldRoots.values()) {
    if (same(old, root)) continue
    const oldPaths = [...scenes.pathsAt(old).values()].sort((a, b) => b.length - a.length)
    for (const p of oldPaths) removeIfEmpty(p)
  }
  return result
}

/** Moves a file or folder; across drives it is copied, checked and then removed at the source. */
function moveEntry(from: string, to: string): void {
  try {
    renameSync(from, to)
    return
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err
  }
  cpSync(from, to, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true })
  if (sizeOf(from) !== sizeOf(to)) {
    rmSync(to, { recursive: true, force: true })
    throw new Error('복사한 크기가 원본과 달라 옮기지 않았습니다')
  }
  rmSync(from, { recursive: true, force: true })
}

function sizeOf(p: string): number {
  const st = statSync(p)
  if (!st.isDirectory()) return st.size
  return readdirSync(p).reduce((n, name) => n + sizeOf(join(p, name)), 0)
}

/**
 * Moves everything in `from` into the existing folder `to`, one entry at a time. A name already
 * taken gets " (2)", " (3)", …. All or nothing: on a failure the moved entries go back.
 * Returns the number of image files moved.
 */
function mergeInto(db: Db, from: string, to: string): number {
  const moved: { src: string; dest: string }[] = []
  try {
    for (const name of readdirSync(from)) {
      const src = join(from, name)
      const dest = freeName(to, name)
      moveEntry(src, dest)
      moved.push({ src, dest })
    }
  } catch (err) {
    for (const m of moved.reverse()) {
      try {
        moveEntry(m.dest, m.src)
      } catch {
        // Best effort; the error below names the scene.
      }
    }
    throw err
  }
  transaction(db, () => {
    for (const m of moved) {
      if (statSync(m.dest).isDirectory()) repointPrefix(db, m.src, m.dest)
      else db.prepare('UPDATE images SET path = ? WHERE lower(path) = lower(?)').run(m.dest, m.src)
    }
  })
  removeIfEmpty(from)
  return moved.filter((m) => IMAGE_EXT.has(extname(m.dest).toLowerCase())).length
}

/** `name` in `dir`, or "stem (2).ext" etc. when it is taken. */
function freeName(dir: string, name: string): string {
  const ext = extname(name)
  const stem = name.slice(0, name.length - ext.length)
  for (let i = 1; i < 100_000; i++) {
    const p = join(dir, i === 1 ? name : `${stem} (${i})${ext}`)
    if (!existsSync(p)) return p
  }
  throw new Error(`빈 파일 이름을 찾지 못했습니다: ${name}`)
}

/** Every image record under folder `from` points at the same file under `to`. */
function repointPrefix(db: Db, from: string, to: string): void {
  const base = from.replace(/[\\/]+$/, '')
  const rows = db
    .prepare('SELECT id, path FROM images WHERE lower(substr(path, 1, ?)) = lower(?)')
    .all(base.length + 1, base + '\\')
    .concat(db.prepare('SELECT id, path FROM images WHERE lower(substr(path, 1, ?)) = lower(?)').all(base.length + 1, base + '/')) as {
    id: number
    path: string
  }[]
  const set = db.prepare('UPDATE images SET path = ? WHERE id = ?')
  const dest = to.replace(/[\\/]+$/, '')
  for (const r of rows) set.run(dest + r.path.slice(base.length), r.id)
}

/** The folder `levels` path segments above `p` (the root a scene folder sat under). */
function ancestorOf(p: string, rel: string): string {
  let cur = p
  const levels = rel.split(/[\\/]/).filter(Boolean).length
  for (let i = 0; i < levels; i++) cur = dirname(cur)
  return cur
}

/** Removes `dir` and its parents while they are empty, stopping before `stop`. */
function removeEmptyUpTo(dir: string, stop: string): void {
  let cur = dir
  while (cur.toLowerCase().startsWith(stop.toLowerCase()) && !same(cur, stop)) {
    if (!removeIfEmpty(cur)) return
    cur = dirname(cur)
  }
}

function removeIfEmpty(dir: string): boolean {
  try {
    if (!existsSync(dir)) return true
    if (readdirSync(dir).length > 0) return false
    rmdirSync(dir)
    return true
  } catch {
    return false
  }
}
