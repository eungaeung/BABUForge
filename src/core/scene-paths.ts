import { join } from 'node:path'
import { safeDirName } from '@shared/scenes'
import type { TreeData } from '@shared/tree'

/**
 * Disk folder for every node of the scene tree:
 *   folders → <root>/<folder>/<sub>…, presets → …/<preset>, scenes → …/<preset>/<scene>
 * Keys: "f:<id>", "p:<id>", "s:<id>". Two siblings whose folder names collide (possible in data
 * from before names had to be unique) are told apart with " (id)" on the later one.
 */
export function computeScenePaths(
  root: string,
  tree: TreeData,
  scenes: { id: number; preset_id: number; name: string }[]
): Map<string, string> {
  const out = new Map<string, string>()
  const name = (n: string): string => safeDirName(n).toLowerCase()

  // Siblings of one parent: folders and presets share the same directory.
  const children = new Map<number | null, { key: string; id: number; name: string }[]>()
  const push = (parent: number | null, entry: { key: string; id: number; name: string }): void => {
    children.set(parent, [...(children.get(parent) ?? []), entry])
  }
  const known = new Set(tree.folders.map((f) => f.id))
  for (const f of tree.folders) push(f.parentId !== null && known.has(f.parentId) ? f.parentId : null, { key: `f:${f.id}`, id: f.id, name: f.name })
  for (const p of tree.items) push(p.folderId !== null && known.has(p.folderId) ? p.folderId : null, { key: `p:${p.id}`, id: p.id, name: p.name })

  const label = (entry: { key: string; id: number; name: string }, siblings: { key: string; id: number; name: string }[]): string => {
    const base = safeDirName(entry.name)
    // Folders win over presets, then lower ids win; the rest get a suffix.
    const rank = (e: { key: string; id: number }): number => (e.key.startsWith('f:') ? 0 : 1e9) + e.id
    const clash = siblings.some((s) => s.key !== entry.key && name(s.name) === name(entry.name) && rank(s) < rank(entry))
    return clash ? `${base} (${entry.id})` : base
  }

  const walk = (parent: number | null, dir: string, depth: number): void => {
    if (depth > 64) return
    const list = children.get(parent) ?? []
    for (const e of list) {
      const path = join(dir, label(e, list))
      out.set(e.key, path)
      if (e.key.startsWith('f:')) walk(e.id, path, depth + 1)
    }
  }
  walk(null, root, 0)

  const byPreset = new Map<number, { id: number; name: string }[]>()
  for (const s of scenes) byPreset.set(s.preset_id, [...(byPreset.get(s.preset_id) ?? []), s])
  for (const [presetId, list] of byPreset) {
    const presetDir = out.get(`p:${presetId}`)
    if (!presetDir) continue
    for (const s of list) {
      const base = safeDirName(s.name)
      const clash = list.some((o) => o.id < s.id && name(o.name) === name(s.name))
      out.set(`s:${s.id}`, join(presetDir, clash ? `${base} (${s.id})` : base))
    }
  }
  return out
}
