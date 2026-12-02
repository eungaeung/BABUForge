import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '@core/core'
import type { Cipher } from '@core/secrets'
import { buildTree, folderPath, type NodeRef, type TreeNode } from '@shared/tree'

const cipher: Cipher = { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() }
let core: Core
let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'babu-tree-'))
  core = createCore({ version: 't', dataDir: dir, picturesDir: dir, cipher })
})
afterEach(() => {
  core.close()
  rmSync(dir, { recursive: true, force: true })
})

/** Compact text form: folders as `Name/` with children indented by their position in the list. */
function outline(nodes: TreeNode[]): string[] {
  return nodes.map((n) =>
    n.type === 'folder' ? `${n.folder.name}(${n.itemCount})[${outline(n.children).join(',')}]` : n.item.name
  )
}

const tree = (): string => outline(buildTree(core.trees.character.data())).join(',')
const char = (name: string, folderId: number | null = null): number =>
  core.characters.create({ folderId, name, prompt: '', negativePrompt: '' }).id
const F = (id: number): NodeRef => ({ type: 'folder', id })
const I = (id: number): NodeRef => ({ type: 'item', id })

describe('folder tree', () => {
  it('keeps one shared order for folders and items, with recursive counts', () => {
    const t = core.trees.character
    const top = t.createFolder(null, 'Hentaiz')
    const asha = t.createFolder(top.id, '애셔')
    char('애셔 히어로슈트 2단계', asha.id)
    const basic = t.createFolder(asha.id, '기본')
    char('히어로 기본', basic.id)
    char('사복 기본', basic.id)
    char('Chars', top.id)
    // Items stay where they were added: no "folders first" rule.
    expect(tree()).toBe('Hentaiz(4)[애셔(3)[애셔 히어로슈트 2단계,기본(2)[히어로 기본,사복 기본]],Chars]')
  })

  it('moves before / after / inside and renumbers siblings', () => {
    const t = core.trees.character
    const a = char('a')
    const b = char('b')
    const f = t.createFolder(null, 'F')
    t.move(I(b), I(a), 'before')
    expect(tree()).toBe('b,a,F(0)[]')
    t.move(F(f.id), I(b), 'before')
    expect(tree()).toBe('F(0)[],b,a')
    t.move(I(a), F(f.id), 'inside')
    expect(tree()).toBe('F(1)[a],b')
    t.move(I(b), I(a), 'after')
    expect(tree()).toBe('F(2)[a,b]')
    t.move(I(a), null, 'after')
    expect(tree()).toBe('F(1)[b],a')
  })

  it('refuses to move a folder into itself or a subfolder', () => {
    const t = core.trees.character
    const outer = t.createFolder(null, 'outer')
    const inner = t.createFolder(outer.id, 'inner')
    expect(() => t.move(F(outer.id), F(inner.id), 'inside')).toThrow('자기 안으로')
    expect(() => t.move(F(outer.id), F(outer.id), 'inside')).toThrow('자기 안으로')
    expect(() => t.move(I(char('x')), I(char('y')), 'inside')).toThrow()
  })

  it('deleting a folder lifts its children into its place', () => {
    const t = core.trees.character
    char('first')
    const f = t.createFolder(null, 'F')
    char('last')
    const sub = t.createFolder(f.id, 'sub')
    char('in-sub', sub.id)
    char('in-f', f.id)
    t.deleteFolder(f.id)
    expect(tree()).toBe('first,sub(1)[in-sub],in-f,last')
  })

  it('keeps kinds apart', () => {
    core.trees.fragment.createFolder(null, 'frag-folder')
    expect(core.trees.character.data().folders).toHaveLength(0)
    const cf = core.trees.character.createFolder(null, 'char-folder')
    expect(core.trees.fragment.folder(cf.id)).toBeNull()
    expect(() => core.fragments.create({ folderId: cf.id, name: 'x', content: '' })).toThrow('폴더')
  })

  it('stores color and collapsed state', () => {
    const t = core.trees.character
    const f = t.createFolder(null, 'F')
    expect(t.updateFolder(f.id, { color: 'teal', collapsed: true })).toMatchObject({ color: 'teal', collapsed: true })
    expect(t.updateFolder(f.id, { color: 'neon' as never }).color).toBe('teal')
    t.setAllCollapsed(false)
    expect(t.folder(f.id)!.collapsed).toBe(false)
  })

  it('folderPath walks up to the root', () => {
    const t = core.trees.character
    const a = t.createFolder(null, 'A')
    const b = t.createFolder(a.id, 'B')
    expect(folderPath(t.data().folders, b.id).map((f) => f.name)).toEqual(['A', 'B'])
  })

  it('closes the gap when an item is removed', () => {
    const a = char('a')
    char('b')
    core.characters.remove(a)
    expect(core.trees.character.data().items.map((i) => i.sortKey)).toEqual([0])
  })
})

describe('fragments', () => {
  it('rejects duplicate names regardless of case and bad characters', () => {
    core.fragments.create({ folderId: null, name: 'Hair', content: 'red\nblue' })
    expect(() => core.fragments.create({ folderId: null, name: 'hair', content: '' })).toThrow('같은 이름')
    expect(() => core.fragments.create({ folderId: null, name: 'a|b', content: '' })).toThrow()
    expect(core.fragments.byName('HAIR')!.content).toBe('red\nblue')
  })
})
