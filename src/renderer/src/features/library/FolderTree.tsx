import { help } from '../../help/content'
import { useCallback, useEffect, useState } from 'react'
import type { FsRoot, FsTreeNode } from '@shared/api'
import { api, onCoreEvent } from '../../api'
import { useLocal } from '../../hooks/useLocal'

interface Props {
  roots: FsRoot[]
  current: string | null
  onOpen: (path: string) => void
  onRootsChanged: (roots: FsRoot[]) => void
  onError: (message: string) => void
  /** Drag-and-drop handlers that move images into a folder. */
  dropProps?: (path: string) => { onDragOver: (e: React.DragEvent) => void; onDragLeave: () => void; onDrop: (e: React.DragEvent) => void }
  /** Folder currently under a drag. */
  dropTarget?: string | null
}

const same = (a: string | null, b: string): boolean => !!a && a.toLowerCase() === b.toLowerCase()

/**
 * Folder tree of the save folders. Each folder shows how many images it holds, counting every
 * folder below it. Children load when a folder is opened.
 */
export function FolderTree({ roots, current, onOpen, onRootsChanged, onError, dropProps, dropTarget }: Props): React.JSX.Element {
  const [open, setOpen] = useLocal<Record<string, boolean>>('babu.library.open', {})
  const [children, setChildren] = useState<Record<string, FsTreeNode[]>>({})
  const [counts, setCounts] = useState<Record<string, number>>({})

  const load = useCallback((path: string) => {
    api.fsTree(path).then(
      (r) => {
        setChildren((c) => ({ ...c, [path.toLowerCase()]: r.nodes }))
        setCounts((c) => ({ ...c, [path.toLowerCase()]: r.count, ...Object.fromEntries(r.nodes.map((n) => [n.path.toLowerCase(), n.count])) }))
      },
      () => setChildren((c) => ({ ...c, [path.toLowerCase()]: [] }))
    )
  }, [])

  // Roots and every folder left open are (re)loaded; counts change when images are added.
  const reloadOpen = useCallback(() => {
    for (const r of roots) if (r.exists) load(r.path)
    for (const [p, isOpen] of Object.entries(open)) if (isOpen) load(p)
  }, [roots, open, load])

  useEffect(() => {
    reloadOpen()
  }, [reloadOpen])

  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null
    return onCoreEvent((e) => {
      if (!['image', 'imagesChanged', 'imageRemoved', 'scenes'].includes(e.type)) return
      if (t) clearTimeout(t)
      t = setTimeout(reloadOpen, 800)
    })
  }, [reloadOpen])

  const toggle = (path: string): void => {
    const key = path.toLowerCase()
    const next = !open[key]
    setOpen((o) => ({ ...o, [key]: next }))
    if (next && !children[key]) load(path)
  }

  const node = (n: FsTreeNode, depth: number): React.ReactNode => {
    const key = n.path.toLowerCase()
    return (
      <li key={key}>
        <div
          className={`ftree-row${same(current, n.path) ? ' active' : ''}${same(dropTarget ?? null, n.path) ? ' drop' : ''}`}
          style={{ paddingLeft: 4 + depth * 14 }}
          {...(dropProps ? dropProps(n.path) : {})}
        >
          <button {...help('tree.expand')} className="ftree-chevron" onClick={() => toggle(n.path)} disabled={!n.hasChildren} aria-label={open[key] ? '접기' : '펼치기'}>
            {n.hasChildren ? <span className={open[key] ? 'chevron open' : 'chevron'}>›</span> : null}
          </button>
          <button className="ftree-name" onClick={() => onOpen(n.path)} title={n.path}>
            {n.name}
          </button>
          <span className="ftree-count">{(counts[key] ?? n.count).toLocaleString()}</span>
        </div>
        {open[key] && children[key] && <ul>{children[key]!.map((c) => node(c, depth + 1))}</ul>}
      </li>
    )
  }

  const rootRow = (r: FsRoot): React.ReactNode => {
    const key = r.path.toLowerCase()
    const kids = children[key] ?? []
    return (
      <li key={key}>
        <div className={`ftree-row root${same(current, r.path) ? ' active' : ''}${same(dropTarget ?? null, r.path) ? ' drop' : ''}`} {...(dropProps && r.exists ? dropProps(r.path) : {})}>
          <button {...help('tree.expand')} className="ftree-chevron" onClick={() => toggle(r.path)} disabled={!r.exists || kids.length === 0} aria-label="펼치기">
            {kids.length > 0 ? <span className={open[key] ? 'chevron open' : 'chevron'}>›</span> : null}
          </button>
          <button className="ftree-name" onClick={() => r.exists && onOpen(r.path)} title={r.path} disabled={!r.exists}>
            {r.label}
            {!r.exists && <small className="muted"> (없음)</small>}
          </button>
          {r.kind === 'main' && (
            <button
              className={r.saveTarget ? 'ftree-target on' : 'ftree-target'}
              title={r.saveTarget ? '새 메인 이미지가 여기에 저장됩니다' : '새 메인 이미지를 여기에 저장'}
              onClick={() => !r.saveTarget && api.mainFolders('target', r.path).then(onRootsChanged, (e: unknown) => onError((e as Error).message))}
            >
              {r.saveTarget ? '저장 중' : '저장 대상으로'}
            </button>
          )}
          <span className="ftree-count">{(counts[key] ?? 0).toLocaleString()}</span>
          {r.kind === 'main' && !r.builtIn && (
            <button
              className="icon"
              title="목록에서 빼기 (폴더와 파일은 그대로)"
              onClick={() => api.mainFolders('remove', r.path).then(onRootsChanged, (e: unknown) => onError((e as Error).message))}
            >
              ×
            </button>
          )}
        </div>
        {open[key] && <ul>{kids.map((c) => node(c, 1))}</ul>}
      </li>
    )
  }

  const mains = roots.filter((r) => r.kind === 'main')
  return (
    <div className="ftree">
      <div className="row spread">
        <strong>메인 폴더</strong>
        <button {...help('lib.addRoot')}
          className="ghost small-btn"
          onClick={() =>
            api.pickFolder().then((r) => {
              if (r.path) api.mainFolders('add', r.path).then(onRootsChanged, (e: unknown) => onError((e as Error).message))
            }, (e: unknown) => onError((e as Error).message))
          }
        >
          + 폴더 추가
        </button>
      </div>
      <small className="muted">새 메인 이미지는 "저장 중" 폴더 아래 날짜 폴더에 저장됩니다.</small>
      <ul>{mains.map(rootRow)}</ul>
      <strong>그 밖의 폴더</strong>
      <ul>{roots.filter((r) => r.kind !== 'main').map(rootRow)}</ul>
    </div>
  )
}
