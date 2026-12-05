import { help } from '../../help/content'
import { useCallback, useEffect, useState } from 'react'
import type { AccountResponse, ImageRecord, QueueJob } from '@shared/api'
import type { AppSettings } from '@shared/settings'
import { api, imageUrl, onCoreEvent, thumbUrl, thumbWidth, dragImage, droppedImage, isImageDrag } from '../../api'
import { useWorkspace } from '../../hooks/useWorkspace'
import { useLocal } from '../../hooks/useLocal'
import { isShortcut, keysTaken } from '../../shortcuts'
import { Wing } from '../../components/Wing'
import { PromptWing } from '../prompt/PromptWing'
import { showError } from '../../components/notices'
import { ExtPanel, type ExtKind } from '../ext/ExtPanels'
import { ImageMenu, targetOf } from '../../components/ImageMenu'
import { ZoomImage } from '../../components/ZoomImage'
import { MetadataDialog } from '../../components/MetadataDialog'
import { applyMetadata } from '../prompt/applyMetadata'
import type { ParsedMetadata } from '@shared/nai/metadata'

interface Props {
  account: AccountResponse
  settings: AppSettings
  active: boolean
}

interface Layout {
  leftW: number
  rightW: number
  extW: number
  leftCollapsed: boolean
  rightCollapsed: boolean
}

const SOURCE_LABEL: Record<ImageRecord['source'], string> = { basic: '메인', scene: '씬', upscale: '업스케일', external: '외부', edited: '편집' }

/** When this window opened; the history shows images from here on unless "전체" is on. */
const SESSION_START = Date.now()

export function MainPage({ account, settings, active }: Props): React.JSX.Element {
  const { ws, update, loaded } = useWorkspace('main')
  const [layout, setLayout] = useLocal<Layout>('babu.layout.main', {
    leftW: 420,
    rightW: 300,
    extW: 380,
    leftCollapsed: false,
    rightCollapsed: false
  })
  const [ext, setExt] = useState<ExtKind | null>(null)
  const [wide, setWide] = useState(false)
  const [count, setCount] = useState(1)
  const [jobs, setJobs] = useState<QueueJob[]>([])
  const [history, setHistory] = useState<ImageRecord[]>([])
  const [selected, setSelected] = useState<ImageRecord | null>(null)
  const [progress, setProgress] = useState<{ step: number; steps: number; preview?: string } | null>(null)
  const setError = showError
  const [menu, setMenu] = useState<{ image: ImageRecord; x: number; y: number } | null>(null)
  const [meta, setMeta] = useState<ParsedMetadata | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [historyUi, setHistoryUi] = useLocal<{ all: boolean; fav?: boolean; size?: number; folded?: boolean }>('babu.historyAll', { all: false })
  // By default the history shows what was made since the app started.
  const shown = (historyUi.all ? history : history.filter((h) => h.createdAt >= SESSION_START)).filter((h) => !historyUi.fav || h.favorite)
  // Thumbnail width the columns aim for (the slider in the history head).
  const thumbSize = Math.max(80, Math.min(260, historyUi.size ?? 140))

  const openMetadata = (img: ImageRecord): void => {
    api.metadataOf(img.id).then(setMeta, (e: unknown) => setError((e as Error).message))
  }
  const imageMenu = (img: ImageRecord) => (e: React.MouseEvent) => {
    e.preventDefault()
    setMenu({ image: img, x: e.clientX, y: e.clientY })
  }

  useEffect(() => {
    void api.images().then(setHistory)
    void api.queue().then(setJobs)
    return onCoreEvent((event) => {
      if (event.type === 'queue') {
        setJobs(event.jobs)
        if (!event.jobs.some((j) => j.status === 'running')) setProgress(null)
      }
      if (event.type === 'progress') setProgress({ step: event.step, steps: event.steps, preview: event.preview })
      // History keeps recording in every mode; it is only shown here.
      if (event.type === 'image') {
        setHistory((h) => [event.image, ...h])
        if (event.image.source === 'basic') setSelected(event.image)
        setProgress(null)
      }
      if (event.type === 'imageUpdated') {
        setHistory((h) => h.map((i) => (i.id === event.image.id ? event.image : i)))
        setSelected((s) => (s?.id === event.image.id ? event.image : s))
      }
      if (event.type === 'imagesChanged') void api.images().then(setHistory)
      if (event.type === 'imageRemoved') {
        setHistory((h) => h.filter((i) => i.id !== event.id))
        setSelected((s) => (s?.id === event.id ? null : s))
      }
    })
  }, [])

  const generate = useCallback(async () => {
    setError(null)
    try {
      await api.generate('main', ws, count)
    } catch (err) {
      setError((err as Error).message)
    }
  }, [ws, count])

  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent): void => {
      if (isShortcut(e, 'generate')) {
        e.preventDefault()
        void generate()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [generate, active])

  // Keys (← → unless changed) step through the history while the preview is the focus of attention.
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent): void => {
      const forward = isShortcut(e, 'history.next')
      if ((!forward && !isShortcut(e, 'history.prev')) || keysTaken(e)) return
      const i = shown.findIndex((h) => h.id === selected?.id)
      const next = shown[i < 0 ? 0 : forward ? Math.min(shown.length - 1, i + 1) : Math.max(0, i - 1)]
      if (next) {
        e.preventDefault()
        setSelected(next)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, shown, selected])

  const openExt = (k: ExtKind): void => {
    if (ext === k) {
      setExt(null)
      setWide(false)
    } else setExt(k)
  }

  const panel = ext && (
    <ExtPanel
      kind={ext}
      ws={ws}
      update={update}
      wide={wide}
      onWide={() => setWide((w) => !w)}
      onClose={() => {
        setExt(null)
        setWide(false)
      }}
    />
  )

  if (!loaded) return <div className="loading">불러오는 중…</div>

  return (
    <div className="mode-layout">
      <Wing
        side="left"
        label="프롬프트"
        width={layout.leftW}
        collapsed={layout.leftCollapsed}
        onResize={(leftW) => setLayout((l) => ({ ...l, leftW }))}
        onToggle={() => setLayout((l) => ({ ...l, leftCollapsed: !l.leftCollapsed }))}
      >
        <PromptWing
          ws={ws}
          active={active}
          update={update}
          account={account}
          settings={settings}
          ext={ext}
          onExt={openExt}
          count={count}
          setCount={setCount}
          onGenerate={() => void generate()}
          jobs={jobs}
          progress={progress}
          selected={selected}
          onUseSeed={(seed) => update((w) => ({ ...w, params: { ...w.params, seed } }))}
        />
      </Wing>

      {panel && !wide && (
        <Wing
          side="left"
          label="확장"
          className="ext-wing"
          width={layout.extW}
          collapsed={false}
          minWidth={300}
          onResize={(extW) => setLayout((l) => ({ ...l, extW }))}
          onToggle={() => setExt(null)}
        >
          {panel}
        </Wing>
      )}

      <main className="center">
        {panel && wide ? (
          panel
        ) : (
          <div
            className={dragOver ? 'preview-area drag-over' : 'preview-area'}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes('Files') && !isImageDrag(e)) return
              e.preventDefault()
              setDragOver(true)
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDragOver(false)
              // An image of the app (the history, for one) comes before files.
              const img = droppedImage(e)
              if (img) {
                const meta = img.imageId !== undefined ? api.metadataOf(img.imageId) : api.fsMetadata(img.path!)
                return void meta.then(setMeta, (err: unknown) => setError((err as Error).message))
              }
              const file = e.dataTransfer.files[0]
              if (file) api.parseMetadata(file).then(setMeta, (err: unknown) => setError((err as Error).message))
            }}
          >
            {progress?.preview ? (
              <img className="preview-img" src={progress.preview} alt="생성 중 미리보기" />
            ) : selected ? (
              <ZoomImage src={imageUrl(selected.id)} alt="선택한 이미지" onContextMenu={imageMenu(selected)} />
            ) : (
              <p className="muted">생성한 이미지가 여기에 표시됩니다. 히스토리 이미지나 이미지 파일을 끌어다 놓으면 메타데이터를 보여 줍니다.</p>
            )}
            {dragOver && <div className="drop-hint">놓으면 메타데이터를 보여 줍니다</div>}
          </div>
        )}
      </main>

      <Wing
        side="right"
        autoCollapseBelow={1280}
        label="히스토리"
        width={layout.rightW}
        collapsed={layout.rightCollapsed}
        minWidth={180}
        onResize={(rightW) => setLayout((l) => ({ ...l, rightW }))}
        onToggle={() => setLayout((l) => ({ ...l, rightCollapsed: !l.rightCollapsed }))}
      >
        <div className="history">
          <div className="row spread history-head">
            <h2 {...help('history.title')}>히스토리</h2>
            <label className="check small" title="끄면 앱을 켠 뒤 만든 이미지만 보입니다">
              <input type="checkbox" checked={historyUi.all} onChange={(e) => setHistoryUi((u) => ({ ...u, all: e.target.checked }))} />
              <span>전체</span>
            </label>
            <label className="check small" title="즐겨찾기한 이미지만 보기">
              <input type="checkbox" checked={!!historyUi.fav} onChange={(e) => setHistoryUi((u) => ({ ...u, fav: e.target.checked }))} />
              <span>★만</span>
            </label>
            <span className="muted">{shown.length}장</span>
          </div>
          <div className="history-size">
            <label {...help('history.size')} title="썸네일 크기">
              <span aria-hidden>▫</span>
              <input type="range" min={80} max={260} step={10} value={thumbSize} aria-label="썸네일 크기" onChange={(e) => setHistoryUi((u) => ({ ...u, size: Number(e.target.value) }))} />
              <span aria-hidden>▢</span>
            </label>
            <button {...help('history.fold')} className="ghost small-btn" aria-pressed={!!historyUi.folded} onClick={() => setHistoryUi((u) => ({ ...u, folded: !u.folded }))}>
              {historyUi.folded ? '펼치기' : '접기'}
            </button>
          </div>
          {/* The grid scrolls inside its own box: a grid that is itself the height-limited box squeezes its rows together. */}
          <div className="thumbs-scroll">
            <div
              className={historyUi.folded ? 'thumbs folded' : 'thumbs'}
              style={{ gridTemplateColumns: `repeat(${Math.max(1, Math.floor((layout.rightW - 20) / thumbSize))}, 1fr)` }}
            >
              {shown.length === 0 && (
                <p className="muted small-note">
                  {historyUi.fav ? '즐겨찾기한 이미지가 없습니다.' : '이번 실행에서 만든 이미지가 아직 없습니다. "전체"를 켜면 예전 이미지도 보입니다.'}
                </p>
              )}
              {shown.map((img) => (
                <button
                  key={img.id}
                  className={selected?.id === img.id ? 'thumb active' : 'thumb'}
                  draggable
                  onDragStart={(e) => dragImage(e, { imageId: img.id, path: img.path })}
                  onClick={() => setSelected(img)}
                  onContextMenu={imageMenu(img)}
                  title={`${SOURCE_LABEL[img.source]} · ${img.width}×${img.height} · ${img.seed ?? ''}`}
                >
                  <img src={thumbUrl(img.id, thumbWidth(thumbSize), thumbWidth(Math.round(thumbSize * 1.5)))} alt="" loading="lazy" />
                  {img.source !== 'basic' && <span className="thumb-tag">{SOURCE_LABEL[img.source]}</span>}
                  {img.favorite && <span className="thumb-fav">★</span>}
                </button>
              ))}
            </div>
          </div>
        </div>
      </Wing>

      {menu && (
        <ImageMenu
          target={targetOf(menu.image)}
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          onMetadata={() => openMetadata(menu.image)}
          onError={setError}
        />
      )}
      {meta && (
        <MetadataDialog
          meta={meta}
          onClose={() => setMeta(null)}
          onApply={(fields) => {
            const m = meta
            setMeta(null)
            applyMetadata(m, fields, update).catch((e: unknown) => setError((e as Error).message))
          }}
        />
      )}
    </div>
  )
}
