import { help } from '../../help/content'
import { FolderOpen, Layers, Redo2, RotateCcw, Save, Undo2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { DEFAULT_EDITOR_OPTIONS, TOOL_SUFFIX, UPSCALE_MODELS, type EditorOptions, type EditorStatus, type EditorTool, type FormatChoice } from '@shared/editor'
import { api, dragImage, droppedImage, fsFileUrl, fsThumbUrl, isImageDrag, onCoreEvent, thumbWidth } from '../../api'
import { PaintCanvas, type PaintHandle } from './PaintCanvas'
import { PAINT_TOOLS, PaintOptions, PaintToolbar } from './PaintOptions'
import { FxOptions } from './FxOptions'
import type { Fx } from './fx'
import { UpscaleOptions } from './UpscaleOptions'
import { RembgOptions } from './RembgOptions'
import { OutputOptions } from './OutputOptions'
import { CompareView } from './CompareView'
import { DirectorPanel, useDirectorChoice } from './DirectorTools'
import { DIRECTOR_TOOLS } from '@shared/director'
import { DEFAULT_BRUSH, DEFAULT_TEXT, NO_ADJUST, type Adjust, type BrushSettings, type PaintTool } from './paint'
import { useLocal } from '../../hooks/useLocal'
import { isShortcut, keysTaken, useShortcutText } from '../../shortcuts'
import { Wing } from '../../components/Wing'
import { showError, toast } from '../../components/notices'

interface Props {
  active: boolean
}

interface EditorUi {
  leftW: number
  rightW: number
  leftCollapsed: boolean
  rightCollapsed: boolean
  recursive: boolean
  /** "일괄 처리" (upscale, background removal, conversion: `EditorOptions.tool`), painting, director tools. */
  mode: 'process' | 'paint' | 'director'
  listW: number
  paintSuffix: string
  /** How a result is compared with its source in the big view. */
  compare: 'off' | 'slider' | 'arrows'
}

const RECENT_COLORS = 8

const STATUS_LABEL = { pending: '대기', running: '', done: '완료', failed: '실패', cancelled: '취소' }

/** The three batch tools share one tab; they differ only in what happens before saving. */
const PROCESS_TOOLS: { id: EditorTool; label: string; verb: string; mark: string }[] = [
  { id: 'upscale', label: '업스케일', verb: '업스케일', mark: '⤢' },
  { id: 'rembg', label: '배경 제거', verb: '배경 제거', mark: '✂' },
  { id: 'convert', label: '형식 변환', verb: '변환', mark: '⇄' }
]

/** Editor mode: batch processing of image files (upscale, background removal, conversion), painting, director tools. */
export function EditorPage({ active }: Props): React.JSX.Element {
  const [ui, setUi] = useLocal<EditorUi>('babu.editor', { leftW: 340, rightW: 300, leftCollapsed: false, rightCollapsed: false, recursive: false, mode: 'process', listW: 150, paintSuffix: '_edit', compare: 'slider' })
  const [opts, setOpts] = useLocal<EditorOptions>('babu.editor.options', DEFAULT_EDITOR_OPTIONS)
  const [inputs, setInputs] = useState<string[]>([])
  const [status, setStatus] = useState<EditorStatus | null>(null)
  const setError = showError
  const keys = useShortcutText()
  const [dragOver, setDragOver] = useState(false)
  const [current, setCurrent] = useState<string | null>(null)
  const [tool, setTool] = useState<PaintTool>('pen')
  const [brush, setBrush] = useLocal<BrushSettings>('babu.editor.brush', DEFAULT_BRUSH)
  const [adjust, setAdjust] = useState<Adjust | null>(null)
  const [fx, setFx] = useState<Fx | null>(null)
  const [fxBusy, setFxBusy] = useState(false)
  const [recent, setRecent] = useLocal<string[]>('babu.editor.recentColors', [])
  /** Top of the right wing, where the layer panel goes (null while the wing is folded). */
  const [layerHost, setLayerHost] = useState<HTMLElement | null>(null)
  const [textStyle, setTextStyle] = useLocal('babu.editor.text', DEFAULT_TEXT)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const paint = useRef<PaintHandle>(null)
  const [director, setDirector] = useDirectorChoice()
  const [directing, setDirecting] = useState(false)
  const listDrag = useRef<{ x: number; w: number } | null>(null)
  /** Result file → the image it was made from (paint saves, director tools, upscale / convert jobs). */
  const [origins, setOrigins] = useState<Record<string, string>>({})
  // Saved before the batch tools shared a tab: "upscale" and "convert" were tabs of their own.
  const mode: EditorUi['mode'] = ui.mode === 'paint' || ui.mode === 'director' ? ui.mode : 'process'
  const setMode = (m: EditorUi['mode']): void => {
    if (m !== 'paint') setFx(null)
    setUi((u) => ({ ...u, mode: m }))
  }
  const processTool = PROCESS_TOOLS.find((t) => t.id === opts.tool) ?? PROCESS_TOOLS[0]!
  /** Picks a batch tool; a name suffix still at another tool's default follows to this one's. */
  const setProcessTool = (t: EditorTool): void => {
    const defaults = Object.values(TOOL_SUFFIX)
    set({ tool: t, suffix: defaults.includes(opts.suffix) ? TOOL_SUFFIX[t] : opts.suffix })
  }
  const setB = (patch: Partial<BrushSettings>): void => setBrush((b) => ({ ...b, ...patch }))
  const set = (patch: Partial<EditorOptions>): void => setOpts((o) => ({ ...o, ...patch }))
  const model = UPSCALE_MODELS.find((m) => m.id === opts.model) ?? UPSCALE_MODELS[0]!
  const scale = model.scales.includes(opts.scale) ? opts.scale : model.scales[model.scales.length - 1]!
  const fail = (e: unknown): void => setError((e as Error).message)

  const add = async (input: Parameters<typeof api.expandInputs>[0]): Promise<void> => {
    try {
      const paths = await api.expandInputs(input)
      setInputs((cur) => [...cur, ...paths.filter((p) => !cur.includes(p))])
      if (paths[0]) setCurrent((c) => c ?? paths[0]!)
      if (!paths.length) setError('이미지 파일(PNG, WebP, JPEG)이 없습니다')
    } catch (e) {
      fail(e)
    }
  }

  useEffect(() => {
    void api.editorStatus().then(setStatus)
    const inbox = (e: Event): void => void add((e as CustomEvent<Parameters<typeof api.expandInputs>[0]>).detail)
    window.addEventListener('babu:editor-inbox', inbox)
    const off = onCoreEvent((e) => {
      if (e.type === 'editor') setStatus(e.status)
    })
    return () => {
      window.removeEventListener('babu:editor-inbox', inbox)
      off()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Find GPUs once the engine is there.
  useEffect(() => {
    if (active && status?.engine.installed && status.gpus === null) void api.probeGpus()
  }, [active, status?.engine.installed, status?.gpus])

  /** Runs on every listed image, or only on the one in the big view. */
  const run = (onlyCurrent = false): void => {
    setError(null)
    const paths = onlyCurrent && current ? [current] : inputs
    api.runEditor(paths, { ...opts, scale }).then(() => {
      if (!onlyCurrent) setInputs([])
    }, fail)
  }

  /** Switching images while painting asks first, so strokes are not lost by accident. */
  const choose = (p: string): void => {
    if (mode === 'paint' && dirty && p !== current && !window.confirm('저장하지 않은 그림이 있습니다. 다른 이미지로 바꿀까요?')) return
    setDirty(false)
    setAdjust(null)
    setFx(null)
    setCurrent(p)
  }

  const useColor = (color: string): void => setRecent((l) => (l[0] === color ? l : [color, ...l.filter((c) => c !== color)].slice(0, RECENT_COLORS)))

  /** Applies the previewed filter or warp. Large pictures take a moment, so "적용 중…" shows first. */
  const applyFx = (): void => {
    if (!fx || fxBusy) return
    setFxBusy(true)
    setTimeout(() => {
      try {
        paint.current?.applyFx()
        setFx(null)
      } catch (e) {
        fail(e)
      } finally {
        setFxBusy(false)
      }
    }, 30)
  }

  /** A preview is not part of the picture yet, so saving would leave it out. */
  const previewing = (): boolean => {
    if (!fx && !adjust) return false
    setError(`${fx ? '필터·변형' : '색 조정'}이 미리보기 상태입니다. 먼저 적용하거나 취소하세요.`)
    return true
  }

  const savePaint = async (): Promise<void> => {
    if (!current || !paint.current || previewing()) return
    setSaving(true)
    setError(null)
    try {
      const blob = await paint.current.toBlob()
      const r = await api.savePainted(current, blob, { ...opts, suffix: ui.paintSuffix })
      setDirty(false)
      setOrigins((o) => ({ ...o, [r.path]: current }))
      toast(`저장했습니다: ${r.path.split(/[\\/]/).pop()}`)
      setInputs((cur) => (cur.includes(r.path) ? cur : [...cur, r.path]))
    } catch (e) {
      fail(e)
    } finally {
      setSaving(false)
    }
  }

  /** Saves the layers as a work file to continue later. */
  const saveWork = async (): Promise<void> => {
    if (!current || !paint.current || previewing()) return
    try {
      const blob = await paint.current.exportWork()
      const name = `${current.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, '')}.babupaint`
      const r = await api.saveWorkFile(name, blob)
      if (r.saved) toast('작업 파일을 저장했습니다')
    } catch (e) {
      fail(e)
    }
  }

  const openWork = (): void => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.babupaint'
    input.onchange = () => {
      const f = input.files?.[0]
      if (f) paint.current?.importWork(f).catch(fail)
    }
    input.click()
  }

  /** Runs the chosen director tool on the image in the big view; the result becomes the current image. */
  const runDirector = async (): Promise<void> => {
    if (!current || directing) return
    setDirecting(true)
    setError(null)
    try {
      const r = await api.runDirector({ path: current, tool: director.tool, prompt: director.prompt, emotion: director.emotion, defry: director.defry, options: opts })
      setInputs((cur) => (cur.includes(r.path) ? cur : [...cur, r.path]))
      setOrigins((o) => ({ ...o, [r.path]: current }))
      setCurrent(r.path)
      const label = DIRECTOR_TOOLS.find((t) => t.id === director.tool)?.label ?? ''
      toast(`${label} 완료${r.cost ? ` (${r.cost} Anlas)` : ''}: ${r.path.split(/[\\/]/).pop()}`, { ms: 4000 })
    } catch (e) {
      fail(e)
    } finally {
      setDirecting(false)
    }
  }

  const engine = status?.engine
  const modelReady = !model.extra || !!status?.models.includes(model.id)
  const needsEngine =
    mode === 'process' && ((opts.tool === 'upscale' && (!engine?.installed || !modelReady)) || (opts.tool === 'rembg' && !status?.rembg.installed))
  const jobs = status?.jobs ?? []
  const activeJobs = jobs.filter((j) => j.status === 'pending' || j.status === 'running')
  const beforeOf = (p: string): string | undefined => origins[p] ?? jobs.find((j) => j.outputPath === p)?.path
  const before = current ? beforeOf(current) : undefined
  /** Puts a result (or any app image) in the list and shows it big, ready for another edit. */
  const openResult = (path: string, source?: string): void => {
    setInputs((cur) => (cur.includes(path) ? cur : [...cur, path]))
    if (source) setOrigins((o) => ({ ...o, [path]: source }))
    choose(path)
  }

  // Paint shortcuts: tools, brush size, save.
  useEffect(() => {
    if (!active || mode !== 'paint') return
    const onKey = (e: KeyboardEvent): void => {
      if (keysTaken(e)) return
      const t = PAINT_TOOLS.find((x) => isShortcut(e, `tool.${x.id}`))
      if (isShortcut(e, 'paint.save')) void savePaint()
      else if (t) {
        if (!fx) setTool(t.id)
      } else if (isShortcut(e, 'brush.smaller')) setB({ size: Math.max(1, Math.round(brush.size / 1.2)) })
      else if (isShortcut(e, 'brush.larger')) setB({ size: Math.min(300, Math.round(brush.size * 1.2) + 1) })
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <div className="mode-layout">
      <Wing
        side="left"
        label="설정"
        width={ui.leftW}
        collapsed={ui.leftCollapsed}
        minWidth={280}
        onResize={(leftW) => setUi((u) => ({ ...u, leftW }))}
        onToggle={() => setUi((u) => ({ ...u, leftCollapsed: !u.leftCollapsed }))}
      >
        <div className="editor-opts">
          <div className="segmented">
            <button {...help('editor.process')} className={mode === 'process' ? 'seg active' : 'seg'} onClick={() => setMode('process')}>
              일괄 처리
            </button>
            <button {...help('editor.paint')} className={mode === 'paint' ? 'seg active' : 'seg'} onClick={() => setMode('paint')}>
              그림
            </button>
            <button {...help('editor.director')} className={mode === 'director' ? 'seg active' : 'seg'} onClick={() => setMode('director')}>
              디렉터
            </button>
          </div>

          {mode === 'director' && (
            <DirectorPanel current={current} choice={director} onChoice={setDirector} onRun={() => void runDirector()} running={directing} onError={setError} />
          )}

          {mode === 'paint' && (
            <PaintOptions
              tool={tool}
              setTool={setTool}
              brush={brush}
              setB={setB}
              textStyle={textStyle}
              setTextStyle={setTextStyle}
              adjust={adjust}
              setAdjust={setAdjust}
              onBake={(a) => paint.current?.bakeAdjust(a)}
              recent={recent}
            >
              <FxOptions fx={fx} setFx={setFx} onApply={applyFx} busy={fxBusy} disabled={!current} />
            </PaintOptions>
          )}

          {mode === 'process' && (
            <div className="process-tools" role="radiogroup" aria-label="처리 방법">
              {PROCESS_TOOLS.map((t) => (
                <button
                  key={t.id}
                  {...help(`editor.${t.id}`)}
                  role="radio"
                  aria-checked={opts.tool === t.id}
                  className={opts.tool === t.id ? 'process-tool active' : 'process-tool'}
                  onClick={() => setProcessTool(t.id)}
                >
                  <span aria-hidden>{t.mark}</span> {t.label}
                </button>
              ))}
            </div>
          )}

          {mode === 'process' && opts.tool === 'upscale' && (
            <UpscaleOptions opts={opts} set={set} status={status} model={model} scale={scale} modelReady={modelReady} fail={fail} previewPath={current} />
          )}
          {mode === 'process' && opts.tool === 'rembg' && <RembgOptions status={status} format={opts.format} fail={fail} />}
          {mode === 'process' && opts.tool === 'convert' && (
            <section className="opt-group">
              <h3>형식 변환</h3>
              <p className="note">그림은 그대로 두고 아래 출력 형식·품질·메타데이터 설정대로 다시 저장합니다.</p>
            </section>
          )}

          <OutputOptions
            opts={opts}
            set={set}
            mode={mode === 'process' ? opts.tool : mode}
            scale={scale}
            paintSuffix={ui.paintSuffix}
            onPaintSuffix={(paintSuffix) => setUi((u) => ({ ...u, paintSuffix }))}
            fail={fail}
          />
        </div>
      </Wing>

      <main className="center editor-center">
        <div className="scene-toolbar">
          <strong>입력 {inputs.length}장</strong>
          <button {...help('editor.addFolder')}
            className="ghost"
            onClick={() =>
              api.pickFolder().then((r) => {
                if (r.path) void add({ folders: [{ path: r.path, recursive: ui.recursive }] })
              }, fail)
            }
          >
            폴더 추가
          </button>
          <label {...help('editor.recursive')} className="check">
            <input type="checkbox" checked={ui.recursive} onChange={(e) => setUi((u) => ({ ...u, recursive: e.target.checked }))} />
            <span>하위 폴더 포함</span>
          </label>
          <button {...help('editor.clear')} className="ghost" onClick={() => (setInputs([]), setCurrent(null))} disabled={!inputs.length}>
            목록 비우기
          </button>
          <span className="spacer" />
          {mode === 'director' ? (
            <button {...help('editor.runDirector')} className="primary" onClick={() => void runDirector()} disabled={!current || directing}>
              {directing ? '실행 중…' : `${DIRECTOR_TOOLS.find((t) => t.id === director.tool)?.label ?? ''} 실행`}
            </button>
          ) : mode === 'paint' ? (
            <>
              <button className="ghost icon-btn" onClick={() => paint.current?.undo()} disabled={!current} title={keys.title('되돌리기', 'undo')} aria-label="되돌리기">
                <Undo2 size={16} />
              </button>
              <button className="ghost icon-btn" onClick={() => paint.current?.redo()} disabled={!current} title={keys.title('다시', 'redo')} aria-label="다시">
                <Redo2 size={16} />
              </button>
              <button className="ghost icon-btn" onClick={() => paint.current?.reset()} disabled={!current} title="원래대로 (그림 전체를 처음으로)" aria-label="원래대로">
                <RotateCcw size={16} />
              </button>
              <span className="toolbar-sep" />
              <button className="ghost icon-btn" onClick={() => void saveWork()} disabled={!current} title="작업 저장: 레이어를 그대로 둔 채 저장 (.babupaint)">
                <Layers size={16} aria-hidden /> 작업 저장
              </button>
              <button className="ghost icon-btn" onClick={openWork} disabled={!current} title="작업 열기: 저장해 둔 작업 파일을 지금 이미지 위에 열기">
                <FolderOpen size={16} aria-hidden /> 작업 열기
              </button>
              <button className="primary icon-btn" onClick={() => void savePaint()} disabled={!current || saving} title={keys.title('저장', 'paint.save')}>
                <Save size={16} aria-hidden /> {saving ? '저장 중…' : dirty ? '저장 *' : '저장'}
              </button>
            </>
          ) : (
            <>
              <button className="ghost" onClick={() => run(true)} disabled={!current || needsEngine} title="크게 보고 있는 이미지 한 장만">
                이 이미지만 {processTool.verb}
              </button>
              <button {...help('editor.runAll')} className="primary" onClick={() => run()} disabled={!inputs.length || needsEngine}>
                {inputs.length}장 전부 {processTool.verb}
              </button>
            </>
          )}
        </div>
        <div
          className={dragOver ? 'editor-body drag-over' : 'editor-body'}
          style={{ gridTemplateColumns: `${ui.listW}px 8px minmax(0, 1fr)` }}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes('Files') && !isImageDrag(e)) return
            e.preventDefault()
            setDragOver(true)
          }}
          onDragLeave={(e) => e.currentTarget === e.target && setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragOver(false)
            // A result dragged from the job list, the history or the library.
            const img = droppedImage(e)
            if (img?.path) return openResult(img.path, beforeOf(img.path))
            const paths = [...e.dataTransfer.files].map((f) => window.babu.pathOf(f)).filter(Boolean)
            // A dropped folder comes through as a path without an image extension.
            const folders = paths.filter((p) => !/\.(png|webp|jpe?g)$/i.test(p)).map((p) => ({ path: p, recursive: ui.recursive }))
            void add({ paths: paths.filter((p) => /\.(png|webp|jpe?g)$/i.test(p)), folders })
          }}
        >
          <div className="editor-list">
            {inputs.map((p) => (
              <div key={p} className={p === current ? 'list-item active' : 'list-item'} title={p} onClick={() => choose(p)}>
                <img src={fsThumbUrl(p, thumbWidth(ui.listW))} alt="" loading="lazy" />
                <span className="input-name">{p.split(/[\\/]/).pop()}</span>
                <button {...help('editor.remove')}
                  className="icon"
                  onClick={(e) => {
                    e.stopPropagation()
                    setInputs((cur) => cur.filter((x) => x !== p))
                    if (p === current) setCurrent(null)
                  }}
                  aria-label="목록에서 빼기"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
          <div {...help('split.handle')}
            className="split-handle"
            role="separator"
            aria-label="목록 너비 조절"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId)
              listDrag.current = { x: e.clientX, w: ui.listW }
            }}
            onPointerMove={(e) => {
              if (!listDrag.current) return
              const w = Math.max(90, Math.min(400, Math.round(listDrag.current.w + e.clientX - listDrag.current.x)))
              setUi((u) => ({ ...u, listW: w }))
            }}
            onPointerUp={() => (listDrag.current = null)}
          />
          <div className="editor-view">
            {!current ? (
              <div className="editor-empty muted">
                <p>여기에 이미지나 폴더를 끌어다 놓거나 "폴더 추가"를 누르세요.</p>
                <p>씬·라이브러리에서 "편집기로 보내기"를 눌러도 들어옵니다. 왼쪽 목록에서 고른 이미지가 크게 보입니다.</p>
              </div>
            ) : mode === 'paint' ? (
              <div className="paint-stage">
                <PaintToolbar tool={tool} setTool={setTool} disabled={!!fx} />
                <div className="paint-area">
                  <PaintCanvas
                    key={current}
                    src={fsFileUrl(current)}
                    tool={tool}
                    brush={brush}
                    adjust={adjust}
                    textStyle={textStyle}
                    fx={fx}
                    onFx={setFx}
                    onUseColor={useColor}
                    onTextStyle={setTextStyle}
                    layerHost={layerHost}
                    onPickColor={(color) => {
                      setB({ color })
                      setTextStyle((t) => ({ ...t, color }))
                      setTool('pen')
                    }}
                    onChange={() => setDirty(paint.current?.dirty() ?? true)}
                    handle={paint}
                  />
                </div>
              </div>
            ) : before && ui.compare !== 'off' ? (
              <CompareView before={fsFileUrl(before)} after={fsFileUrl(current)} mode={ui.compare} active={active} />
            ) : (
              <img className="editor-preview" src={fsFileUrl(current)} alt="" />
            )}
            {current && mode !== 'paint' && before && (
              <div className="compare-switch segmented" role="group" aria-label="원본과 결과 비교">
                {(
                  [
                    ['off', '결과만'],
                    ['slider', '슬라이더'],
                    ['arrows', '← →']
                  ] as const
                ).map(([k, label]) => (
                  <button {...help(`compare.${k}`)} key={k} className={ui.compare === k ? 'seg active' : 'seg'} onClick={() => setUi((u) => ({ ...u, compare: k }))}>
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </main>

      <Wing
        side="right"
        autoCollapseBelow={1280}
        label="작업"
        width={ui.rightW}
        collapsed={ui.rightCollapsed}
        minWidth={240}
        onResize={(rightW) => setUi((u) => ({ ...u, rightW }))}
        onToggle={() => setUi((u) => ({ ...u, rightCollapsed: !u.rightCollapsed }))}
      >
        <div className="editor-jobs">
          {mode === 'paint' && current && <div className="layer-dock" ref={setLayerHost} />}
          <div className="row spread">
            <h3>작업 {activeJobs.length ? `${activeJobs.length}개 남음` : ''}</h3>
            <div className="row">
              {activeJobs.length > 0 && (
                <button {...help('editor.stopAll')} className="ghost" onClick={() => void api.cancelEditor()}>
                  모두 중지
                </button>
              )}
              <button {...help('editor.clearJobs')} className="ghost" onClick={() => void api.clearEditor()} disabled={!jobs.length}>
                끝난 것 지우기
              </button>
            </div>
          </div>
          {jobs.length === 0 && <p className="muted">아직 작업이 없습니다.</p>}
          {jobs.map((j) => (
            <div
              key={j.id}
              className={`upscale-job ${j.status}`}
              draggable={!!j.outputPath}
              onDragStart={(e) => j.outputPath && dragImage(e, { path: j.outputPath })}
            >
              {j.outputPath && (
                <button className="job-thumb" onClick={() => openResult(j.outputPath!, j.path)} title="크게 보기 · 끌어서 목록에 넣으면 다시 편집">
                  <img src={fsThumbUrl(j.outputPath, 256)} alt="" loading="lazy" onError={(e) => (e.currentTarget.style.display = 'none')} />
                </button>
              )}
              <div className="row spread">
                <span className="job-name" title={j.path}>
                  {PROCESS_TOOLS.find((t) => t.id === j.tool)?.mark ?? '⇄'} {j.name}
                </span>
                <span className="muted">{j.status === 'running' ? `${Math.round(j.progress)}%` : STATUS_LABEL[j.status]}</span>
              </div>
              {j.status === 'running' && (
                <div className="progress">
                  <span style={{ width: `${j.progress}%` }} />
                </div>
              )}
              {j.error && <small className="error-text">{j.error}</small>}
              {j.outputPath && (
                <button className="link" onClick={() => void api.revealOutput(j.outputPath!)} title={j.outputPath}>
                  결과 보기
                </button>
              )}
              {j.status === 'pending' && (
                <button {...help('editor.cancelJob')} className="link" onClick={() => void api.cancelEditor(j.id)}>
                  취소
                </button>
              )}
            </div>
          ))}
        </div>
      </Wing>
    </div>
  )
}
