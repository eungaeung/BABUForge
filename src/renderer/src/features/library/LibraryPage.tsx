import { help, type HelpId } from '../../help/content'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FsListing, FsRoot, ImageRecord, ImageSource, LibraryQuery } from '@shared/api'
import type { ParsedMetadata } from '@shared/nai/metadata'
import { MODEL_CHOICES, pickerModel } from '@shared/nai/models'
import { api, dragImage, droppedImage, isImageDrag, fsFileUrl, fsThumbUrl, onCoreEvent, sendToEditor, thumbWidth } from '../../api'
import { useLocal } from '../../hooks/useLocal'
import { isShortcut, keysTaken, useShortcutText } from '../../shortcuts'
import { useWorkspace } from '../../hooks/useWorkspace'
import { Wing } from '../../components/Wing'
import { LightboxNav } from '../../components/LightboxNav'
import { failNotice, showError, toast, trashToast } from '../../components/notices'
import { MetadataDialog } from '../../components/MetadataDialog'
import { ImageMenu } from '../../components/ImageMenu'
import { VirtualGrid } from '../../components/VirtualGrid'
import { applyMetadata } from '../prompt/applyMetadata'
import { FolderTree } from './FolderTree'
import { DEFAULT_FILTERS, SearchFilters, SOURCE_LABEL, type Filters } from './SearchFilters'
import { LibraryDetail } from './LibraryDetail'
import { NameDialog } from '../../components/NameDialog'

interface Props {
  active: boolean
}

/** One file in the grid, whether or not the library has a record for it. */
interface Item {
  path: string
  name: string
  record: ImageRecord | null
}

interface LibUi {
  view: 'folders' | 'search'
  folder: string | null
  leftW: number
  rightW: number
  leftCollapsed: boolean
  rightCollapsed: boolean
  columns: number
  /** Folder view order. */
  sort: 'name' | 'newest' | 'oldest' | 'size'
  favFirst: boolean
}

const PAGE = 120

const fileName = (p: string): string => p.split(/[\\/]/).pop() ?? p

/** Two clicks to confirm, for actions that remove files. */
function ConfirmButton(props: { onConfirm: () => void; disabled?: boolean; className?: string; helpId: HelpId; children: React.ReactNode; armedText?: string }): React.JSX.Element {
  const [armed, setArmed] = useState(false)
  return (
    <button
      {...help(props.helpId)}
      className={armed ? `danger ${props.className ?? ''}` : `ghost danger-text ${props.className ?? ''}`}
      disabled={props.disabled}
      onClick={(e) => {
        e.stopPropagation()
        if (armed) {
          setArmed(false)
          props.onConfirm()
        } else setArmed(true)
      }}
      onBlur={() => setArmed(false)}
    >
      {armed ? (props.armedText ?? '한 번 더 누르면 삭제') : props.children}
    </button>
  )
}

/**
 * Library mode: a file explorer over the save folders (메인 / 씬 / 외부), with a search view over
 * every image the app knows. Works on files, so images the app did not make show up too.
 */
export function LibraryPage({ active }: Props): React.JSX.Element {
  const keys = useShortcutText()
  const [ui, setUi] = useLocal<LibUi>('babu.library.ui', {
    view: 'folders',
    folder: null,
    leftW: 280,
    rightW: 340,
    leftCollapsed: false,
    rightCollapsed: false,
    columns: 6,
    sort: 'name',
    favFirst: false
  })
  const [naming, setNaming] = useState<{ title: string; initial: string; confirm: string; run: (name: string) => Promise<unknown> } | null>(null)
  const [dropFolder, setDropFolder] = useState<string | null>(null)
  const [filters, setFilters] = useLocal<Filters>('babu.library.filters', DEFAULT_FILTERS)
  const [roots, setRoots] = useState<FsRoot[]>([])
  const [listing, setListing] = useState<FsListing | null>(null)
  const [found, setFound] = useState<{ items: ImageRecord[]; total: number }>({ items: [], total: 0 })
  const [models, setModels] = useState<string[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [anchor, setAnchor] = useState<string | null>(null)
  const [focus, setFocus] = useState<string | null>(null)
  const [viewer, setViewer] = useState<number | null>(null)
  const [menu, setMenu] = useState<{ item: Item; x: number; y: number } | null>(null)
  const [meta, setMeta] = useState<ParsedMetadata | null>(null)
  const setError = showError
  const [dragOver, setDragOver] = useState(false)
  const gridRef = useRef<HTMLDivElement>(null)
  const [gridW, setGridW] = useState(900)
  const loading = useRef(false)
  const main = useWorkspace(active ? 'main' : null)

  const notice = (m: string): void => toast(m)
  const fail = failNotice

  // ---- data ----
  const loadFolder = useCallback(
    (path: string | null) => {
      if (!path) return setListing(null)
      api.fsList(path).then((l) => {
        setListing(l)
        setError(null)
      }, (e: unknown) => {
        setListing(null)
        fail(e)
      })
    },
    []
  )

  const query = useMemo<LibraryQuery>(
    () => ({
      ...(filters.sources.length ? { sources: filters.sources } : {}),
      ...(filters.favorite ? { favorite: true } : {}),
      ...(filters.period !== 'all' ? { since: Date.now() - Number(filters.period) * 86_400_000 } : {}),
      ...(filters.model ? { model: filters.model } : {}),
      ...(filters.text.trim() ? { text: filters.text.trim() } : {}),
      ...(filters.shape !== 'all' ? { shape: filters.shape } : {}),
      ...(filters.characters.length ? { characters: filters.characters, charactersAll: filters.charactersAll } : {}),
      order: filters.order
    }),
    [filters]
  )
  const search = useCallback(() => {
    loading.current = true
    api
      .library({ ...query, limit: PAGE, offset: 0 })
      .then(setFound, fail)
      .finally(() => (loading.current = false))
  }, [query])

  const reload = useCallback(() => (ui.view === 'folders' ? loadFolder(ui.folder) : search()), [ui.view, ui.folder, loadFolder, search])

  useEffect(() => {
    if (!active) return
    void api.fsRoots().then((r) => {
      setRoots(r)
      // Start in the save target; also fall back there when the remembered folder is no longer
      // inside any root (removed main folder, changed save folder).
      const key = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
      const inside = (p: string): boolean => r.some((x) => key(p) === key(x.path) || key(p).startsWith(key(x.path) + '/'))
      const start = r.find((x) => x.saveTarget) ?? r[0]
      if ((!ui.folder || !inside(ui.folder)) && start) setUi((u) => ({ ...u, folder: start.path }))
    })
    void api.libraryModels().then(setModels)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])

  useEffect(() => {
    if (!active) return
    const t = setTimeout(reload, ui.view === 'search' && filters.text ? 300 : 0)
    return () => clearTimeout(t)
  }, [reload, active, ui.view, filters.text])

  // Only the visible library follows changes; a hidden one reloads when it is opened again.
  useEffect(() => {
    if (!active) return
    let t: ReturnType<typeof setTimeout> | undefined
    const off = onCoreEvent((e) => {
      if (!['image', 'imagesChanged', 'imageUpdated', 'imageRemoved', 'scenes'].includes(e.type)) return
      // Bursts of events (bulk delete, batch generation) reload once.
      clearTimeout(t)
      t = setTimeout(reload, 250)
    })
    return () => {
      off()
      clearTimeout(t)
    }
  }, [reload, active])

  useEffect(() => {
    const el = gridRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setGridW(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const items: Item[] = useMemo(() => {
    if (ui.view !== 'folders') return found.items.map((r) => ({ path: r.path, name: fileName(r.path), record: r }))
    const files = [...(listing?.files ?? [])]
    const by: Record<LibUi['sort'], (a: (typeof files)[number], b: (typeof files)[number]) => number> = {
      name: (a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }),
      newest: (a, b) => b.mtime - a.mtime,
      oldest: (a, b) => a.mtime - b.mtime,
      size: (a, b) => b.size - a.size
    }
    files.sort((a, b) => (ui.favFirst ? Number(!!b.record?.favorite) - Number(!!a.record?.favorite) : 0) || by[ui.sort ?? 'name'](a, b))
    return files.map((f) => ({ path: f.path, name: f.name, record: f.record }))
  }, [ui.view, ui.sort, ui.favFirst, listing, found])

  /** Width / height of each thumbnail; files without a record are shown 2:3. */
  const ratios = useMemo(() => items.map((i) => (i.record?.width && i.record.height ? i.record.width / i.record.height : 2 / 3)), [items])

  /** Moves the dragged files (the whole selection when the dragged one is selected) into a folder. */
  const moveInto = (target: string, dragged?: string): void => {
    const paths = dragged && !selected.has(dragged) ? [dragged] : [...selected]
    if (!paths.length) return
    api.fsMove(paths, target).then((r) => {
      setSelected(new Set())
      if (r.moved) toast(`${r.moved}개를 옮겼습니다`, { undo: () => api.fsMoveBack(r.moves) })
      else toast(r.note ?? '옮긴 파일이 없습니다')
    }, fail)
  }
  const folderDrop = (target: string) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!isImageDrag(e)) return
      e.preventDefault()
      e.stopPropagation()
      setDropFolder(target)
    },
    onDragLeave: () => setDropFolder((d) => (d === target ? null : d)),
    onDrop: (e: React.DragEvent) => {
      const img = droppedImage(e)
      setDropFolder(null)
      if (!img?.path) return
      e.preventDefault()
      e.stopPropagation()
      moveInto(target, img.path)
    }
  })
  const rename = (path: string): void => {
    setNaming({
      title: '이름 바꾸기',
      initial: fileName(path),
      confirm: '바꾸기',
      run: (name) =>
        api.fsRename(path, name).then((r) => {
          if (ui.folder && ui.folder.toLowerCase() === path.toLowerCase()) setUi((u) => ({ ...u, folder: r.path }))
          reload()
        })
    })
  }
  const total = ui.view === 'folders' ? items.length : found.total
  const focusItem = items.find((i) => i.path === focus) ?? null
  const viewed = viewer !== null ? (items[viewer] ?? null) : null
  const sel = items.filter((i) => selected.has(i.path))
  const cellW = Math.max(60, (gridW - (ui.columns - 1) * 8) / ui.columns)

  const loadMore = (): void => {
    if (ui.view !== 'search' || loading.current || found.items.length >= found.total) return
    loading.current = true
    api
      .library({ ...query, limit: PAGE, offset: found.items.length })
      .then((r) => setFound((cur) => ({ total: r.total, items: [...cur.items, ...r.items.filter((i) => !cur.items.some((c) => c.id === i.id))] })))
      .finally(() => (loading.current = false))
  }

  // ---- selection ----
  const pick = (item: Item, e: React.MouseEvent): void => {
    setFocus(item.path)
    if (e.shiftKey && anchor !== null) {
      const a = items.findIndex((i) => i.path === anchor)
      const b = items.findIndex((i) => i.path === item.path)
      const [lo, hi] = a < b ? [a, b] : [b, a]
      setSelected(new Set(items.slice(lo, hi + 1).map((i) => i.path)))
      return
    }
    if (e.ctrlKey || e.metaKey) {
      setSelected((cur) => {
        const n = new Set(cur)
        if (n.has(item.path)) n.delete(item.path)
        else n.add(item.path)
        return n
      })
    } else setSelected(new Set([item.path]))
    setAnchor(item.path)
  }

  useEffect(() => {
    if (!active) return
    const key = (e: KeyboardEvent): void => {
      if (keysTaken(e)) return
      if (isShortcut(e, 'library.selectAll') && viewer === null) {
        e.preventDefault()
        setSelected(new Set(items.map((i) => i.path)))
      }
      // With an image open, Esc only closes the image.
      if (e.key === 'Escape' && viewer === null) setSelected(new Set())
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [active, items, viewer])

  // ---- actions ----
  const act = (paths: string[], action: 'favorite' | 'unfavorite' | 'trash', done?: string): void => {
    api.fsAction(paths, action).then((r) => {
      if (action === 'trash') {
        setSelected((cur) => new Set([...cur].filter((p) => !paths.includes(p))))
        trashToast((done ?? '휴지통으로 보냈습니다').replace('{n}', String(r.count)), r.undo)
      } else if (done) notice(done.replace('{n}', String(r.count)))
    }, fail)
  }
  /** One button: favorite all when any is not yet a favorite, otherwise clear them all. */
  const toggleFavorite = (list: Item[]): void => {
    const allFav = list.every((i) => i.record?.favorite)
    act(
      list.map((i) => i.path),
      allFav ? 'unfavorite' : 'favorite'
    )
  }
  const openFolder = (path: string): void => {
    setSelected(new Set())
    setFocus(null)
    setUi((u) => ({ ...u, view: 'folders', folder: path }))
  }
  const crumbs = (): { name: string; path: string }[] => {
    if (!ui.folder) return []
    const root = roots.find((r) => ui.folder!.toLowerCase().startsWith(r.path.toLowerCase()))
    if (!root) return [{ name: ui.folder, path: ui.folder }]
    const rest = ui.folder.slice(root.path.length).split(/[\\/]/).filter(Boolean)
    const out = [{ name: root.label, path: root.path }]
    let p = root.path
    for (const seg of rest) {
      p = `${p}\\${seg}`
      out.push({ name: seg, path: p })
    }
    return out
  }

  const dropFiles = async (files: FileList): Promise<void> => {
    let n = 0
    for (const f of [...files]) {
      try {
        await api.addToLibrary(f)
        n++
      } catch (e) {
        setError(`${f.name}: ${(e as Error).message}`)
      }
    }
    if (n) notice(`${n}장을 외부 이미지 폴더에 넣었습니다`)
  }

  const setF = (patch: Partial<Filters>): void => setFilters((f) => ({ ...f, ...patch }))

  return (
    <div className="mode-layout">
      <Wing
        side="left"
        label="탐색"
        width={ui.leftW}
        collapsed={ui.leftCollapsed}
        minWidth={220}
        onResize={(leftW) => setUi((u) => ({ ...u, leftW }))}
        onToggle={() => setUi((u) => ({ ...u, leftCollapsed: !u.leftCollapsed }))}
      >
        <div className="lib-filters">
          <div className="segmented">
            <button {...help('lib.folders')} className={ui.view === 'folders' ? 'seg active' : 'seg'} onClick={() => setUi((u) => ({ ...u, view: 'folders' }))}>
              폴더
            </button>
            <button {...help('lib.search')} className={ui.view === 'search' ? 'seg active' : 'seg'} onClick={() => setUi((u) => ({ ...u, view: 'search' }))}>
              전체 검색
            </button>
          </div>

          {ui.view === 'folders' ? (
            <>
              <FolderTree roots={roots} current={ui.folder} onOpen={openFolder} onRootsChanged={setRoots} onError={setError} dropProps={folderDrop} dropTarget={dropFolder} />
            </>
          ) : (
            <SearchFilters filters={filters} setF={setF} setFilters={setFilters} models={models} />
          )}
        </div>
      </Wing>

      <main className="center lib-center">
        {ui.view === 'folders' && (
          <div className="crumbs">
            {crumbs().map((c, i, all) => (
              <span key={c.path}>
                <button {...help('lib.crumb')} className="link" onClick={() => openFolder(c.path)}>
                  {c.name}
                </button>
                {i < all.length - 1 && ' › '}
              </span>
            ))}
            {ui.folder && (
              <>
                <button {...help('lib.newFolder')}
                  className="ghost small-btn"
                  onClick={() =>
                    setNaming({ title: '새 폴더', initial: '새 폴더', confirm: '만들기', run: (name) => api.fsMkdir(ui.folder!, name).then(() => reload()) })
                  }
                >
                  + 새 폴더
                </button>
                <button {...help('lib.explorer')} className="ghost small-btn" onClick={() => void api.fsAction([ui.folder!], 'open-folder').catch(fail)}>
                  탐색기에서 열기
                </button>
              </>
            )}
          </div>
        )}
        <div className="scene-toolbar">
          <strong>{total.toLocaleString()}장</strong>
          <button {...help('lib.selectAll')} className="ghost" onClick={() => setSelected(new Set(items.map((i) => i.path)))} disabled={!items.length}>
            전체 선택
          </button>
          <button {...help('sel.none')} className="ghost" onClick={() => setSelected(new Set())} disabled={!sel.length}>
            전체 해제
          </button>
          {sel.length > 0 && (
            <>
              <span className="sep" />
              <span>{sel.length}장 선택</span>
              <button {...help('lib.favorite')} className="ghost" onClick={() => toggleFavorite(sel)}>
                {sel.every((i) => i.record?.favorite) ? '★ 즐겨찾기 해제' : '☆ 즐겨찾기'}
              </button>
              <button {...help('lib.zip')} className="ghost" onClick={() => api.zipPaths(sel.map((i) => i.path)).then((r) => r.saved && notice(`${r.count}장을 zip으로 저장했습니다`), fail)}>
                zip 저장
              </button>
              <button {...help('sel.editor')} className="ghost" onClick={() => sendToEditor({ paths: sel.map((i) => i.path) })}>
                편집기로 보내기
              </button>
              <button className="ghost" onClick={() => api.pickFolder().then((r) => r.path && moveInto(r.path), fail)} title="다른 폴더로 옮기기 (끌어서 폴더에 놓아도 됩니다)">
                옮기기…
              </button>
              <ConfirmButton helpId="lib.delete" onConfirm={() => act(sel.map((i) => i.path), 'trash', '{n}장을 휴지통으로 보냈습니다')}>삭제</ConfirmButton>
            </>
          )}
          <span className="spacer" />
          {ui.view === 'folders' && (
            <>
              <select {...help('lib.sort')} value={ui.sort ?? 'name'} onChange={(e) => setUi((u) => ({ ...u, sort: e.target.value as LibUi['sort'] }))} aria-label="정렬">
                <option value="name">이름순</option>
                <option value="newest">최신순</option>
                <option value="oldest">오래된 순</option>
                <option value="size">큰 파일 순</option>
              </select>
              <label {...help('lib.favFirst')} className="check">
                <input type="checkbox" checked={!!ui.favFirst} onChange={(e) => setUi((u) => ({ ...u, favFirst: e.target.checked }))} />
                <span>즐겨찾기 먼저</span>
              </label>
            </>
          )}
          <label {...help('images.columns')} className="row">
            <span className="muted">한 줄에</span>
            <select value={ui.columns} onChange={(e) => setUi((u) => ({ ...u, columns: Number(e.target.value) }))}>
              {[2, 3, 4, 5, 6, 7, 8, 10, 12].map((n) => (
                <option key={n} value={n}>
                  {n}장
                </option>
              ))}
            </select>
          </label>
        </div>
        <div
          ref={gridRef}
          className={dragOver ? 'lib-grid drag-over' : 'lib-grid'}
          onScroll={(e) => {
            const el = e.currentTarget
            if (el.scrollTop + el.clientHeight > el.scrollHeight - 600) loadMore()
          }}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes('Files')) return
            e.preventDefault()
            setDragOver(true)
          }}
          onDragLeave={(e) => e.currentTarget === e.target && setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragOver(false)
            if (e.dataTransfer.files.length) void dropFiles(e.dataTransfer.files)
          }}
        >
          {ui.view === 'folders' && !!listing?.dirs.length && (
            <div className="lib-folders" style={{ gridTemplateColumns: `repeat(${ui.columns}, minmax(0, 1fr))` }}>
              {listing.dirs.map((d) => (
                <button
                  key={d.path}
                  className={dropFolder === d.path ? 'lib-folder drop' : 'lib-folder'}
                  onDoubleClick={() => openFolder(d.path)}
                  onClick={() => openFolder(d.path)}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    rename(d.path)
                  }}
                  title={`${d.path}\n우클릭: 이름 바꾸기 · 이미지를 끌어다 놓으면 이 폴더로 옮김`}
                  {...folderDrop(d.path)}
                >
                  <span className="folder-icon">📁</span>
                  <span className="folder-name">{d.name}</span>
                </button>
              ))}
            </div>
          )}
          {items.length === 0 && !(ui.view === 'folders' && listing?.dirs.length) && (
            <p className="muted empty">이미지가 없습니다. 파일을 끌어다 놓으면 외부 이미지 폴더로 복사해 넣습니다.</p>
          )}
          <VirtualGrid scroller={gridRef} ratios={ratios} columns={ui.columns} gap={8}>
            {(i) => {
              const it = items[i]!
              const r = it.record
              return (
                <div
                  key={it.path}
                  className={`lib-thumb${selected.has(it.path) ? ' picked' : ''}${focus === it.path ? ' focus' : ''}`}
                  style={{ aspectRatio: ratios[i] }}
                  onClick={(e) => pick(it, e)}
                  onDoubleClick={() => setViewer(i)}
                  draggable
                  onDragStart={(e) => dragImage(e, { path: it.path, ...(r ? { imageId: r.id } : {}) })}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    setMenu({ item: it, x: e.clientX, y: e.clientY })
                  }}
                  title={`${it.name}${r ? ` · ${r.width}×${r.height}` : ''}\n클릭: 고르기 · 더블클릭: 크게 보기 · 우클릭: 메뉴\n끌기: 폴더로 옮기기`}
                >
                  <img src={fsThumbUrl(it.path, thumbWidth(cellW))} alt="" loading="lazy" draggable={false} />
                  <button
                    className={r?.favorite ? 'quick fav on' : 'quick fav'}
                    title={r?.favorite ? '즐겨찾기 해제' : '즐겨찾기'}
                    onClick={(e) => {
                      e.stopPropagation()
                      act([it.path], r?.favorite ? 'unfavorite' : 'favorite')
                    }}
                  >
                    {r?.favorite ? '★' : '☆'}
                  </button>
                  <ConfirmButton className="quick del" helpId="images.trash" armedText="삭제?" onConfirm={() => act([it.path], 'trash')}>
                    🗑
                  </ConfirmButton>
                  {r && r.source !== 'basic' && <span className="thumb-tag bottom">{SOURCE_LABEL[r.source]}</span>}
                </div>
              )
            }}
          </VirtualGrid>
          {ui.view === 'search' && found.items.length < found.total && (
            <button className="ghost load-more" onClick={loadMore}>
              더 보기 ({found.items.length}/{found.total})
            </button>
          )}
        </div>
        {dragOver && <div className="drop-hint">놓으면 외부 이미지 폴더(사진\BABUForge\external)로 복사합니다</div>}
      </main>

      <Wing
        side="right"
        autoCollapseBelow={1280}
        label="상세"
        width={ui.rightW}
        collapsed={ui.rightCollapsed}
        minWidth={240}
        onResize={(rightW) => setUi((u) => ({ ...u, rightW }))}
        onToggle={() => setUi((u) => ({ ...u, rightCollapsed: !u.rightCollapsed }))}
      >
        {focusItem ? (
          <LibraryDetail focusItem={focusItem} onView={() => setViewer(items.indexOf(focusItem))} toggleFavorite={toggleFavorite} setMeta={setMeta} fail={fail} />
        ) : (
          <div className="wing-empty muted">이미지를 누르면 여기에 자세히 보입니다. Ctrl·Shift로 여러 장을 고를 수 있습니다. {keys.title('전체 선택', 'library.selectAll')}</div>
        )}
      </Wing>

      {viewer !== null && viewer >= 0 && (
        <div className="lightbox" onClick={() => setViewer(null)} onWheel={(e) => setViewer((v) => Math.max(0, Math.min(items.length - 1, (v ?? 0) + (e.deltaY > 0 ? 1 : -1))))}>
          {viewed && (
            <img
              src={fsFileUrl(viewed.path)}
              alt=""
              onClick={(e) => e.stopPropagation()}
              onContextMenu={(e) => {
                e.preventDefault()
                setMenu({ item: viewed, x: e.clientX, y: e.clientY })
              }}
            />
          )}
          <LightboxNav
            index={viewer}
            count={items.length}
            onIndex={setViewer}
            onClose={() => setViewer(null)}
            favorite={!!viewed?.record?.favorite}
            onFavorite={() => viewed && toggleFavorite([viewed])}
            onTrash={() => viewed && act([viewed.path], 'trash')}
          />
          {viewed && (
            <div className="lightbox-bar">
              {viewer + 1} / {items.length} · {viewed.name}
            </div>
          )}
        </div>
      )}
      {menu && (
        <ImageMenu
          target={{ path: menu.item.path, favorite: !!menu.item.record?.favorite, ...(menu.item.record ? { id: menu.item.record.id } : {}) }}
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          onMetadata={() => void api.fsMetadata(menu.item.path).then(setMeta, fail)}
          onError={setError}
          actions={{
            rename: () => rename(menu.item.path),
            move: () => void api.pickFolder().then((r) => r.path && moveInto(r.path, menu.item.path), fail),
            favorite: () => toggleFavorite([menu.item]),
            trash: () => act([menu.item.path], 'trash')
          }}
        />
      )}
      {naming && (
        <NameDialog
          title={naming.title}
          initial={naming.initial}
          confirmLabel={naming.confirm}
          onClose={() => setNaming(null)}
          onConfirm={(name) => {
            const run = naming.run
            setNaming(null)
            run(name).catch(fail)
          }}
        />
      )}
      {meta && (
        <MetadataDialog
          meta={meta}
          onClose={() => setMeta(null)}
          onApply={(fields) => {
            const m = meta
            setMeta(null)
            applyMetadata(m, fields, main.update).then(() => notice('메인 프롬프트에 적용했습니다'), fail)
          }}
        />
      )}
    </div>
  )
}
