import { transaction, type Db } from './db'
import {
  descendantFolderIds,
  FOLDER_COLORS,
  type DropPosition,
  type FolderColor,
  type NodeRef,
  type TreeData,
  type TreeFolder,
  type TreeItem,
  type TreeKind
} from '@shared/tree'
import { safeDirName } from '@shared/scenes'

/** Item table behind each tree kind. Names are fixed here, never taken from input. */
const ITEM_TABLE: Record<TreeKind, string> = {
  character: 'characters',
  fragment: 'fragments',
  reference: 'refs',
  vibe: 'vibes',
  scene_preset: 'scene_presets'
}

export class TreeError extends Error {}

interface FolderRow {
  id: number
  parent_id: number | null
  name: string
  color: string | null
  collapsed: number
  sort_key: number
}

interface ItemRow {
  id: number
  folder_id: number | null
  name: string
  sort_key: number
}

const toFolder = (r: FolderRow): TreeFolder => ({
  id: r.id,
  parentId: r.parent_id,
  name: r.name,
  color: (FOLDER_COLORS as readonly string[]).includes(r.color ?? '') ? (r.color as FolderColor) : null,
  collapsed: r.collapsed === 1,
  sortKey: r.sort_key
})

const toItem = (r: ItemRow): TreeItem => ({ id: r.id, folderId: r.folder_id, name: r.name, sortKey: r.sort_key })

/**
 * Folder tree for one kind. Siblings (folders and items under one parent) share a single
 * 0..n-1 ordering that is rewritten whenever something moves in or out.
 */
export class TreeRepo {
  private readonly table: string

  /** Scene presets and their folders are directories, so sibling names must differ. */
  private readonly uniqueNames: boolean

  constructor(
    private readonly db: Db,
    readonly kind: TreeKind
  ) {
    this.table = ITEM_TABLE[kind]
    this.uniqueNames = kind === 'scene_preset'
  }

  private siblingNames(parentId: number | null, self?: NodeRef): string[] {
    const folders = this.db.prepare('SELECT id, name FROM folders WHERE kind = ? AND parent_id IS ?').all(this.kind, parentId) as { id: number; name: string }[]
    const items = this.db.prepare(`SELECT id, name FROM ${this.table} WHERE folder_id IS ?`).all(parentId) as { id: number; name: string }[]
    return [
      ...folders.filter((f) => !(self?.type === 'folder' && self.id === f.id)).map((f) => f.name),
      ...items.filter((i) => !(self?.type === 'item' && self.id === i.id)).map((i) => i.name)
    ].map((n) => safeDirName(n).toLowerCase())
  }

  /** Throws if another folder or item under `parentId` already has this (folder) name. */
  assertNameFree(parentId: number | null, name: string, self?: NodeRef): void {
    if (!this.uniqueNames) return
    if (this.siblingNames(parentId, self).includes(safeDirName(name).toLowerCase())) {
      throw new TreeError(`같은 위치에 같은 이름이 이미 있습니다: ${name.trim()}`)
    }
  }

  /** `name`, or `name 2`, `name 3`… when the name is taken under `parentId`. */
  freeName(parentId: number | null, name: string): string {
    if (!this.uniqueNames) return name
    const taken = new Set(this.siblingNames(parentId))
    if (!taken.has(safeDirName(name).toLowerCase())) return name
    for (let i = 2; ; i++) if (!taken.has(safeDirName(`${name} ${i}`).toLowerCase())) return `${name} ${i}`
  }

  data(): TreeData {
    const folders = (
      this.db
        .prepare('SELECT id, parent_id, name, color, collapsed, sort_key FROM folders WHERE kind = ?')
        .all(this.kind) as unknown as FolderRow[]
    ).map(toFolder)
    const items = (
      this.db.prepare(`SELECT id, folder_id, name, sort_key FROM ${this.table}`).all() as unknown as ItemRow[]
    ).map(toItem)
    return { folders, items }
  }

  folder(id: number): TreeFolder | null {
    const row = this.db
      .prepare('SELECT id, parent_id, name, color, collapsed, sort_key FROM folders WHERE id = ? AND kind = ?')
      .get(id, this.kind) as FolderRow | undefined
    return row ? toFolder(row) : null
  }

  private requireFolder(id: number | null): void {
    if (id !== null && !this.folder(id)) throw new TreeError('폴더를 찾을 수 없습니다')
  }

  /** Children of a parent in display order. */
  private siblings(parentId: number | null): NodeRef[] {
    const folders = this.db
      .prepare('SELECT id, sort_key FROM folders WHERE kind = ? AND parent_id IS ?')
      .all(this.kind, parentId) as { id: number; sort_key: number }[]
    const items = this.db
      .prepare(`SELECT id, sort_key FROM ${this.table} WHERE folder_id IS ?`)
      .all(parentId) as { id: number; sort_key: number }[]
    return [
      ...folders.map((f) => ({ ref: { type: 'folder' as const, id: f.id }, key: f.sort_key, tie: 0 })),
      ...items.map((i) => ({ ref: { type: 'item' as const, id: i.id }, key: i.sort_key, tie: 1 }))
    ]
      .sort((a, b) => a.key - b.key || a.tie - b.tie)
      .map((s) => s.ref)
  }

  private writeOrder(parentId: number | null, refs: NodeRef[]): void {
    const setFolder = this.db.prepare('UPDATE folders SET parent_id = ?, sort_key = ? WHERE id = ? AND kind = ?')
    const setItem = this.db.prepare(`UPDATE ${this.table} SET folder_id = ?, sort_key = ? WHERE id = ?`)
    refs.forEach((r, i) => {
      if (r.type === 'folder') setFolder.run(parentId, i, r.id, this.kind)
      else setItem.run(parentId, i, r.id)
    })
  }

  private parentOf(ref: NodeRef): number | null {
    if (ref.type === 'folder') {
      const f = this.folder(ref.id)
      if (!f) throw new TreeError('폴더를 찾을 수 없습니다')
      return f.parentId
    }
    const row = this.db.prepare(`SELECT folder_id FROM ${this.table} WHERE id = ?`).get(ref.id) as
      | { folder_id: number | null }
      | undefined
    if (!row) throw new TreeError('항목을 찾을 수 없습니다')
    return row.folder_id
  }

  /** Sort key for a new node placed last under `parentId`. */
  nextKey(parentId: number | null): number {
    return this.siblings(parentId).length
  }

  private tx<T>(fn: () => T): T {
    return transaction(this.db, fn)
  }

  createFolder(parentId: number | null, name: string): TreeFolder {
    const clean = name.trim()
    if (!clean) throw new TreeError('폴더 이름이 비었습니다')
    return this.tx(() => {
      this.requireFolder(parentId)
      const res = this.db
        .prepare('INSERT INTO folders (kind, parent_id, name, sort_key) VALUES (?, ?, ?, ?)')
        .run(this.kind, parentId, this.freeName(parentId, clean), this.nextKey(parentId))
      return this.folder(Number(res.lastInsertRowid))!
    })
  }

  updateFolder(id: number, patch: { name?: string; color?: FolderColor | null; collapsed?: boolean }): TreeFolder {
    const f = this.folder(id)
    if (!f) throw new TreeError('폴더를 찾을 수 없습니다')
    const name = patch.name === undefined ? f.name : patch.name.trim()
    if (!name) throw new TreeError('폴더 이름이 비었습니다')
    if (name !== f.name) this.assertNameFree(f.parentId, name, { type: 'folder', id })
    const color =
      patch.color === undefined ? f.color : patch.color === null || FOLDER_COLORS.includes(patch.color) ? patch.color : f.color
    const collapsed = patch.collapsed ?? f.collapsed
    this.db
      .prepare('UPDATE folders SET name = ?, color = ?, collapsed = ? WHERE id = ? AND kind = ?')
      .run(name, color, collapsed ? 1 : 0, id, this.kind)
    return this.folder(id)!
  }

  setAllCollapsed(collapsed: boolean): void {
    this.db.prepare('UPDATE folders SET collapsed = ? WHERE kind = ?').run(collapsed ? 1 : 0, this.kind)
  }

  /** Deletes the folder only. Its children move up one level, into the folder's old place. */
  deleteFolder(id: number): void {
    this.tx(() => {
      const f = this.folder(id)
      if (!f) throw new TreeError('폴더를 찾을 수 없습니다')
      const children = this.siblings(id)
      const parentSiblings = this.siblings(f.parentId)
      const at = parentSiblings.findIndex((r) => r.type === 'folder' && r.id === id)
      parentSiblings.splice(at, 1, ...children)
      this.writeOrder(f.parentId, parentSiblings)
      this.db.prepare('DELETE FROM folders WHERE id = ? AND kind = ?').run(id, this.kind)
    })
  }

  /**
   * Moves a node before/after another node, inside a folder (last), or to the end of the root
   * when `target` is null. A folder cannot move into itself or its own subfolders.
   */
  move(node: NodeRef, target: NodeRef | null, position: DropPosition): void {
    this.tx(() => {
      const oldParent = this.parentOf(node)
      let newParent: number | null
      if (target === null) newParent = null
      else if (position === 'inside') {
        if (target.type !== 'folder') throw new TreeError('항목 안에는 넣을 수 없습니다')
        this.requireFolder(target.id)
        newParent = target.id
      } else newParent = this.parentOf(target)

      if (node.type === 'folder' && newParent !== null) {
        const blocked = descendantFolderIds(this.data().folders, node.id)
        if (blocked.has(newParent)) throw new TreeError('폴더를 자기 안으로 옮길 수 없습니다')
      }
      if (target && target.type === node.type && target.id === node.id) return
      if (oldParent !== newParent && this.uniqueNames) {
        const own =
          node.type === 'folder'
            ? this.folder(node.id)!.name
            : (this.db.prepare(`SELECT name FROM ${this.table} WHERE id = ?`).get(node.id) as { name: string }).name
        this.assertNameFree(newParent, own, node)
      }

      const same = (r: NodeRef): boolean => r.type === node.type && r.id === node.id
      const from = this.siblings(oldParent).filter((r) => !same(r))
      const to = oldParent === newParent ? from : this.siblings(newParent).filter((r) => !same(r))
      let index = to.length
      if (target && position !== 'inside') {
        const t = to.findIndex((r) => r.type === target.type && r.id === target.id)
        index = t < 0 ? to.length : position === 'before' ? t : t + 1
      }
      to.splice(index, 0, node)
      if (oldParent !== newParent) this.writeOrder(oldParent, from)
      this.writeOrder(newParent, to)
    })
  }

  /** Closes the gap an item left behind after it was deleted. */
  compact(parentId: number | null): void {
    this.writeOrder(parentId, this.siblings(parentId))
  }
}
