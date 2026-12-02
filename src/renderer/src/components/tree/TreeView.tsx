import { help } from '../../help/content'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  buildTree,
  descendantFolderIds,
  filterTree,
  FOLDER_COLORS,
  type DropPosition,
  type FolderColor,
  type NodeRef,
  type TreeData,
  type TreeFolder,
  type TreeItem,
  type TreeKind,
  type TreeNode
} from '@shared/tree'
import { api } from '../../api'
import './tree.css'
import { showError } from '../notices'

export interface TreeViewProps {
  kind: TreeKind
  data: TreeData
  setData: React.Dispatch<React.SetStateAction<TreeData>>
  /** Word used in menus, e.g. "캐릭터". */
  itemLabel: string
  selectedItemId?: number | null
  onSelectItem?: (item: TreeItem) => void
  /** Creates a new item in the folder and returns its id. Leave out to hide "new item". */
  onCreateItem?: (folderId: number | null) => Promise<number | null>
  onRenameItem: (item: TreeItem, name: string) => Promise<void>
  onDeleteItem: (item: TreeItem) => Promise<void>
  /** Extra controls at the start of an item row, e.g. an on/off checkbox. */
  renderItemPrefix?: (item: TreeItem) => React.ReactNode
  /** Extra text at the end of an item row, e.g. a count. */
  renderItemSuffix?: (item: TreeItem) => React.ReactNode
  /** Shows only matching items (and the folders that lead to them). */
  filter?: string
  /** Shown right under the selected item, e.g. its editor. */
  renderItemDetail?: (item: TreeItem) => React.ReactNode
}

type Menu =
  | { x: number; y: number; node: { type: 'folder'; folder: TreeFolder } }
  | { x: number; y: number; node: { type: 'item'; item: TreeItem } }
  | { x: number; y: number; node: { type: 'root' } }

type Drop = { key: string; position: DropPosition } | null

const keyOf = (r: NodeRef): string => `${r.type}:${r.id}`

export function TreeView(props: TreeViewProps): React.JSX.Element {
  const { kind, data, setData, itemLabel } = props
  const [menu, setMenu] = useState<Menu | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [dragging, setDragging] = useState<NodeRef | null>(null)
  const [drop, setDrop] = useState<Drop>(null)
  const [moveDialog, setMoveDialog] = useState<NodeRef | null>(null)
  const setError = showError

  const nodes = useMemo(() => {
    const tree = buildTree(data)
    const q = props.filter?.trim().toLowerCase()
    return q ? filterTree(tree, q) : tree
  }, [data, props.filter])

  const run = (p: Promise<unknown>): void => {
    setError(null)
    p.catch((err: unknown) => setError((err as Error).message))
  }

  const toggle = (f: TreeFolder): void => {
    // Update at once so the click feels instant; the server event confirms it.
    setData((d) => ({ ...d, folders: d.folders.map((x) => (x.id === f.id ? { ...x, collapsed: !x.collapsed } : x)) }))
    run(api.updateFolder(kind, f.id, { collapsed: !f.collapsed }))
  }

  const newFolder = async (parentId: number | null): Promise<void> => {
    const f = await api.createFolder(kind, parentId, '새 폴더')
    if (parentId !== null) await api.updateFolder(kind, parentId, { collapsed: false })
    setRenaming(`folder:${f.id}`)
  }

  const newItem = async (folderId: number | null): Promise<void> => {
    if (!props.onCreateItem) return
    const id = await props.onCreateItem(folderId)
    if (folderId !== null) await api.updateFolder(kind, folderId, { collapsed: false })
    if (id !== null) setRenaming(`item:${id}`)
  }

  const commitRename = (node: TreeNode, name: string): void => {
    setRenaming(null)
    const clean = name.trim()
    if (node.type === 'folder') {
      if (clean && clean !== node.folder.name) run(api.updateFolder(kind, node.folder.id, { name: clean }))
    } else if (clean && clean !== node.item.name) run(props.onRenameItem(node.item, clean))
  }

  const zoneFor = (e: React.DragEvent, isFolder: boolean): DropPosition => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const y = (e.clientY - rect.top) / rect.height
    if (!isFolder) return y < 0.5 ? 'before' : 'after'
    return y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'inside'
  }

  const canDropOn = (target: NodeRef): boolean => {
    if (!dragging) return false
    if (dragging.type === target.type && dragging.id === target.id) return false
    if (dragging.type === 'folder' && target.type === 'folder') {
      return !descendantFolderIds(data.folders, dragging.id).has(target.id)
    }
    return true
  }

  const rowDrag = (ref: NodeRef, isFolder: boolean) => ({
    draggable: renaming !== keyOf(ref),
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.effectAllowed = 'move'
      e.dataTransfer.setData('text/plain', keyOf(ref))
      setDragging(ref)
    },
    onDragEnd: () => {
      setDragging(null)
      setDrop(null)
    },
    onDragOver: (e: React.DragEvent) => {
      if (!canDropOn(ref)) return
      e.preventDefault()
      e.stopPropagation()
      const position = zoneFor(e, isFolder)
      setDrop((d) => (d?.key === keyOf(ref) && d.position === position ? d : { key: keyOf(ref), position }))
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (dragging && canDropOn(ref)) run(api.moveNode(kind, dragging, ref, zoneFor(e, isFolder)))
      setDragging(null)
      setDrop(null)
    }
  })

  const renderNode = (n: TreeNode): React.ReactNode => {
    const ref: NodeRef = n.type === 'folder' ? { type: 'folder', id: n.folder.id } : { type: 'item', id: n.item.id }
    const k = keyOf(ref)
    const dropClass = drop?.key === k ? ` drop-${drop.position}` : ''
    // Nesting comes from the nested list (indented with a guide line), so the rows themselves step in.
    const indent = { paddingLeft: 8 }

    if (n.type === 'folder') {
      const f = n.folder
      return (
        <li key={k}>
          <div {...help('tree.folder')}
            className={`tree-row folder${dropClass}${dragging && keyOf(dragging) === k ? ' dragging' : ''}`}
            style={indent}
            onClick={() => renaming !== k && toggle(f)}
            onContextMenu={(e) => {
              e.preventDefault()
              e.stopPropagation()
              setMenu({ x: e.clientX, y: e.clientY, node: { type: 'folder', folder: f } })
            }}
            {...rowDrag(ref, true)}
          >
            <span className={f.collapsed ? 'chevron' : 'chevron open'} aria-hidden>
              ›
            </span>
            {f.color && <span className={`color-bar c-${f.color}`} />}
            {renaming === k ? (
              <RenameInput value={f.name} onDone={(v) => commitRename(n, v)} />
            ) : (
              <span className="name">{f.name}</span>
            )}
            <span className="count">{n.itemCount}</span>
          </div>
          {!f.collapsed && n.children.length > 0 && <ul className="tree-children">{n.children.map(renderNode)}</ul>}
        </li>
      )
    }

    const item = n.item
    return (
      <li key={k}>
        <div {...help('tree.item')}
          className={`tree-row item${props.selectedItemId === item.id ? ' selected' : ''}${dropClass}${
            dragging && keyOf(dragging) === k ? ' dragging' : ''
          }`}
          style={indent}
          onClick={() => props.onSelectItem?.(item)}
          onContextMenu={(e) => {
            e.preventDefault()
            e.stopPropagation()
            setMenu({ x: e.clientX, y: e.clientY, node: { type: 'item', item } })
          }}
          {...rowDrag(ref, false)}
        >
          {props.renderItemPrefix?.(item)}
          {renaming === k ? (
            <RenameInput value={item.name} onDone={(v) => commitRename(n, v)} />
          ) : (
            <span className="name">{item.name}</span>
          )}
          {props.renderItemSuffix?.(item)}
        </div>
        {props.selectedItemId === item.id && props.renderItemDetail && (
          <div className="tree-detail">
            {props.renderItemDetail(item)}
          </div>
        )}
      </li>
    )
  }

  return (
    <div className="tree">
      <div className="tree-toolbar">
        <button {...help('tree.newFolder')} className="ghost" onClick={() => run(newFolder(null))}>
          + 폴더
        </button>
        {props.onCreateItem && (
          <button {...help('tree.newItem')} className="ghost" onClick={() => run(newItem(null))}>
            + {itemLabel}
          </button>
        )}
      </div>
      <ul
        className="tree-root"
        onContextMenu={(e) => {
          e.preventDefault()
          setMenu({ x: e.clientX, y: e.clientY, node: { type: 'root' } })
        }}
      >
        {nodes.map(renderNode)}
        {/* Dropping on the empty area below moves to the end of the top level. */}
        <li
          className={`tree-tail${drop?.key === 'root' ? ' drop-after' : ''}`}
          onDragOver={(e) => {
            if (!dragging) return
            e.preventDefault()
            setDrop({ key: 'root', position: 'after' })
          }}
          onDragLeave={() => setDrop((d) => (d?.key === 'root' ? null : d))}
          onDrop={(e) => {
            e.preventDefault()
            if (dragging) run(api.moveNode(kind, dragging, null, 'after'))
            setDragging(null)
            setDrop(null)
          }}
        >
          {nodes.length === 0 && <span className="muted">비어 있습니다. 우클릭이나 위 버튼으로 추가하세요.</span>}
        </li>
      </ul>

      {menu && (
        <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          {menu.node.type === 'root' && (
            <>
              <MenuItem onClick={() => run(newFolder(null))}>새 폴더</MenuItem>
              {props.onCreateItem && <MenuItem onClick={() => run(newItem(null))}>새 {itemLabel}</MenuItem>}
            </>
          )}
          {menu.node.type === 'folder' &&
            (() => {
              const f = menu.node.folder
              return (
                <>
                  {props.onCreateItem && <MenuItem onClick={() => run(newItem(f.id))}>여기에 새 {itemLabel}</MenuItem>}
                  <MenuItem onClick={() => run(newFolder(f.id))}>하위 폴더 만들기</MenuItem>
                  <MenuItem onClick={() => setRenaming(`folder:${f.id}`)}>이름 변경</MenuItem>
                  <MenuItem onClick={() => setMoveDialog({ type: 'folder', id: f.id })}>다른 폴더로 이동…</MenuItem>
                  <div className="menu-colors" role="group" aria-label="폴더 색상">
                    {FOLDER_COLORS.map((c) => (
                      <button
                        key={c}
                        className={`swatch c-${c}${f.color === c ? ' active' : ''}`}
                        aria-label={c}
                        onClick={() => {
                          run(api.updateFolder(kind, f.id, { color: c as FolderColor }))
                          setMenu(null)
                        }}
                      />
                    ))}
                    <button
                      className="swatch none"
                      aria-label="색 없음"
                      onClick={() => {
                        run(api.updateFolder(kind, f.id, { color: null }))
                        setMenu(null)
                      }}
                    >
                      ×
                    </button>
                  </div>
                  <ConfirmItem onConfirm={() => run(api.deleteFolder(kind, f.id))}>
                    폴더 삭제 (안의 항목은 상위로)
                  </ConfirmItem>
                </>
              )
            })()}
          {menu.node.type === 'item' &&
            (() => {
              const item = menu.node.item
              return (
                <>
                  <MenuItem onClick={() => setRenaming(`item:${item.id}`)}>이름 변경</MenuItem>
                  <MenuItem onClick={() => setMoveDialog({ type: 'item', id: item.id })}>다른 폴더로 이동…</MenuItem>
                  <ConfirmItem onConfirm={() => run(props.onDeleteItem(item))}>{itemLabel} 삭제</ConfirmItem>
                </>
              )
            })()}
        </ContextMenu>
      )}

      {moveDialog && (
        <MoveDialog
          data={data}
          node={moveDialog}
          onClose={() => setMoveDialog(null)}
          onPick={(folderId) => {
            setMoveDialog(null)
            run(
              folderId === null
                ? api.moveNode(kind, moveDialog, null, 'after')
                : api.moveNode(kind, moveDialog, { type: 'folder', id: folderId }, 'inside')
            )
          }}
        />
      )}
    </div>
  )
}

function RenameInput({ value, onDone }: { value: string; onDone: (v: string) => void }): React.JSX.Element {
  const ref = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])
  const finish = (v: string): void => {
    if (done.current) return
    done.current = true
    onDone(v)
  }
  return (
    <input
      ref={ref}
      className="rename"
      defaultValue={value}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(e.currentTarget.value)
        if (e.key === 'Escape') finish(value)
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  )
}

export function ContextMenu(props: { x: number; y: number; onClose: () => void; children: React.ReactNode }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const onClose = useRef(props.onClose)
  onClose.current = props.onClose
  const [pos, setPos] = useState({ left: props.x, top: props.y })

  // Keep the menu inside the window.
  useEffect(() => {
    const r = ref.current?.getBoundingClientRect()
    if (r) {
      setPos({
        left: Math.max(4, Math.min(props.x, window.innerWidth - r.width - 8)),
        top: Math.max(4, Math.min(props.y, window.innerHeight - r.height - 8))
      })
    }
  }, [props.x, props.y])

  useEffect(() => {
    const close = (e: Event): void => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return
      if (e.type === 'mousedown' && ref.current?.contains(e.target as Node)) return
      onClose.current()
    }
    const blur = (): void => onClose.current()
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', close)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', close)
      window.removeEventListener('blur', blur)
    }
  }, [])
  return (
    <div ref={ref} className="context-menu" style={pos} role="menu" onClick={props.onClose}>
      {props.children}
    </div>
  )
}

export function MenuItem(props: { onClick: () => void; children: React.ReactNode; disabled?: boolean; title?: string }): React.JSX.Element {
  return (
    <button role="menuitem" className="menu-item" onClick={props.onClick} disabled={props.disabled} title={props.title}>
      {props.children}
    </button>
  )
}

/** Delete entries need a second click, so a slip of the mouse cannot remove anything. */
export function ConfirmItem(props: { onConfirm: () => void; children: React.ReactNode; title?: string }): React.JSX.Element {
  const [armed, setArmed] = useState(false)
  return (
    <button
      title={props.title}
      role="menuitem"
      className={armed ? 'menu-item danger-text armed' : 'menu-item danger-text'}
      onClick={(e) => {
        if (!armed) {
          e.stopPropagation()
          setArmed(true)
          return
        }
        props.onConfirm()
      }}
    >
      {armed ? '한 번 더 누르면 삭제' : props.children}
    </button>
  )
}

function MoveDialog(props: {
  data: TreeData
  node: NodeRef
  onClose: () => void
  onPick: (folderId: number | null) => void
}): React.JSX.Element {
  const blocked = props.node.type === 'folder' ? descendantFolderIds(props.data.folders, props.node.id) : new Set<number>()
  const rows: { folder: TreeFolder; depth: number }[] = []
  const walk = (nodes: TreeNode[]): void => {
    for (const n of nodes) {
      if (n.type !== 'folder' || blocked.has(n.folder.id)) continue
      rows.push({ folder: n.folder, depth: n.depth })
      walk(n.children)
    }
  }
  walk(buildTree(props.data))
  return (
    <div className="modal-backdrop" onMouseDown={props.onClose}>
      <div className="modal" role="dialog" aria-label="다른 폴더로 이동" onMouseDown={(e) => e.stopPropagation()}>
        <h2>다른 폴더로 이동</h2>
        <div className="move-list">
          <button className="menu-item" onClick={() => props.onPick(null)}>
            (최상위)
          </button>
          {rows.map(({ folder, depth }) => (
            <button key={folder.id} className="menu-item" style={{ paddingLeft: 12 + depth * 16 }} onClick={() => props.onPick(folder.id)}>
              {folder.color && <span className={`color-bar c-${folder.color}`} />}
              {folder.name}
            </button>
          ))}
        </div>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="ghost" onClick={props.onClose}>
            취소
          </button>
        </div>
      </div>
    </div>
  )
}
