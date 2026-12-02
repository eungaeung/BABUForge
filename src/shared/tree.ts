/**
 * Folder trees shared by scene presets, character cards and fragments.
 * Folders and items under the same parent share one ordering (`sortKey`), so a user can place
 * a folder between two items and it stays there.
 */

export type TreeKind = 'character' | 'fragment' | 'reference' | 'vibe' | 'scene_preset'

export const TREE_KINDS: TreeKind[] = ['character', 'fragment', 'reference', 'vibe', 'scene_preset']

export interface TreeFolder {
  id: number
  parentId: number | null
  name: string
  color: FolderColor | null
  collapsed: boolean
  sortKey: number
}

export interface TreeItem {
  id: number
  folderId: number | null
  name: string
  sortKey: number
  /** Character: changes with the card's picture; absent without one. */
  thumb?: string
  /** Fragment: lines it chooses from (comments and blank lines left out). */
  lines?: number
}

export interface TreeData {
  folders: TreeFolder[]
  items: TreeItem[]
}

export type NodeRef = { type: 'folder' | 'item'; id: number }
export type DropPosition = 'before' | 'inside' | 'after'

export const FOLDER_COLORS = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink'] as const
export type FolderColor = (typeof FOLDER_COLORS)[number]

export type TreeNode =
  | { type: 'folder'; folder: TreeFolder; children: TreeNode[]; itemCount: number; depth: number }
  | { type: 'item'; item: TreeItem; depth: number }

/** Nests the flat lists. `itemCount` counts items in all subfolders too. */
export function buildTree(data: TreeData): TreeNode[] {
  const childFolders = new Map<number | null, TreeFolder[]>()
  const childItems = new Map<number | null, TreeItem[]>()
  const known = new Set(data.folders.map((f) => f.id))
  for (const f of data.folders) {
    const parent = f.parentId !== null && known.has(f.parentId) ? f.parentId : null
    childFolders.set(parent, [...(childFolders.get(parent) ?? []), f])
  }
  for (const i of data.items) {
    const parent = i.folderId !== null && known.has(i.folderId) ? i.folderId : null
    childItems.set(parent, [...(childItems.get(parent) ?? []), i])
  }

  const visiting = new Set<number>()
  const build = (parent: number | null, depth: number): TreeNode[] => {
    const nodes: (TreeNode & { key: number; tie: number })[] = []
    for (const f of childFolders.get(parent) ?? []) {
      if (visiting.has(f.id)) continue // A cycle in bad data must not hang the UI.
      visiting.add(f.id)
      const children = build(f.id, depth + 1)
      visiting.delete(f.id)
      const itemCount = children.reduce((n, c) => n + (c.type === 'item' ? 1 : c.itemCount), 0)
      nodes.push({ type: 'folder', folder: f, children, itemCount, depth, key: f.sortKey, tie: 0 })
    }
    for (const i of childItems.get(parent) ?? []) nodes.push({ type: 'item', item: i, depth, key: i.sortKey, tie: 1 })
    nodes.sort((a, b) => a.key - b.key || a.tie - b.tie)
    return nodes.map(({ key: _k, tie: _t, ...n }) => n as TreeNode)
  }
  return build(null, 0)
}

/** Items whose name has `q` (lower case) and the folders that lead to them. A folder that matches keeps everything. */
export function filterTree(nodes: TreeNode[], q: string): TreeNode[] {
  const out: TreeNode[] = []
  for (const n of nodes) {
    if (n.type === 'item') {
      if (n.item.name.toLowerCase().includes(q)) out.push(n)
    } else {
      const children = n.folder.name.toLowerCase().includes(q) ? n.children : filterTree(n.children, q)
      if (children.length) out.push({ ...n, children, folder: { ...n.folder, collapsed: false } })
    }
  }
  return out
}

/** IDs of a folder and every folder below it. */
export function descendantFolderIds(folders: TreeFolder[], rootId: number): Set<number> {
  const out = new Set<number>([rootId])
  let grew = true
  while (grew) {
    grew = false
    for (const f of folders) {
      if (f.parentId !== null && out.has(f.parentId) && !out.has(f.id)) {
        out.add(f.id)
        grew = true
      }
    }
  }
  return out
}

/** Folder names from the root down to `folderId`, for display and save paths. */
export function folderPath(folders: TreeFolder[], folderId: number | null): TreeFolder[] {
  const byId = new Map(folders.map((f) => [f.id, f]))
  const path: TreeFolder[] = []
  const seen = new Set<number>()
  let cur = folderId === null ? undefined : byId.get(folderId)
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id)
    path.unshift(cur)
    cur = cur.parentId === null ? undefined : byId.get(cur.parentId)
  }
  return path
}
