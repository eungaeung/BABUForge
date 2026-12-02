import { useCallback, useEffect, useState } from 'react'
import type { AccountResponse, ImageRecord, QueueJob } from '@shared/api'
import type { AppSettings } from '@shared/settings'
import type { PresetView } from '@shared/scenes'
import type { ParsedMetadata } from '@shared/nai/metadata'
import { api, onCoreEvent } from '../../api'
import { useWorkspace } from '../../hooks/useWorkspace'
import { useLocal } from '../../hooks/useLocal'
import { isShortcut } from '../../shortcuts'
import { Wing } from '../../components/Wing'
import { ImageMenu, targetOf } from '../../components/ImageMenu'
import { MetadataDialog } from '../../components/MetadataDialog'
import { PromptWing } from '../prompt/PromptWing'
import { showError, toast } from '../../components/notices'
import { applyMetadata } from '../prompt/applyMetadata'
import { ExtPanel, type ExtKind } from '../ext/ExtPanels'
import { PresetPicker } from './PresetPicker'
import { SceneGrid } from './SceneGrid'
import { SceneDetail } from './SceneDetail'

interface Props {
  account: AccountResponse
  settings: AppSettings
  active: boolean
}

interface SceneUi {
  presetId: number | null
  columns: number
  ratio: 'portrait' | 'landscape' | 'square'
  detailColumns: number
  detailFormW: number
  leftW: number
  extW: number
  leftCollapsed: boolean
}

export function ScenePage({ account, settings, active }: Props): React.JSX.Element {
  const [ui, setUi] = useLocal<SceneUi>('babu.scene', { presetId: null, columns: 4, ratio: 'portrait', detailColumns: 5, detailFormW: 460, leftW: 420, extW: 380, leftCollapsed: false })
  const { ws, update, loaded, reload } = useWorkspace(ui.presetId === null ? null : `preset:${ui.presetId}`)
  const [view, setView] = useState<PresetView | null>(null)
  const [detailId, setDetailId] = useState<number | null>(null)
  const [quickId, setQuickId] = useState<number | null>(null)
  const [ext, setExt] = useState<ExtKind | null>(null)
  const [wide, setWide] = useState(false)
  const [jobs, setJobs] = useState<QueueJob[]>([])
  const [progress, setProgress] = useState<{ step: number; steps: number } | null>(null)
  const setError = showError
  const [menu, setMenu] = useState<{ image: ImageRecord; x: number; y: number } | null>(null)
  const [meta, setMeta] = useState<ParsedMetadata | null>(null)
  const notice = useCallback((m: string) => toast(m), [])

  // Live sync: watch the open preset's folders while the Scene tab is showing.
  useEffect(() => {
    void api.watchPreset(active ? ui.presetId : null)
    return () => void api.watchPreset(null)
  }, [active, ui.presetId])

  const loadView = useCallback(() => {
    if (ui.presetId === null) return setView(null)
    api.presetView(ui.presetId).then(setView, () => {
      setView(null)
      setUi((u) => ({ ...u, presetId: null }))
    })
  }, [ui.presetId, setUi])

  useEffect(() => {
    setDetailId(null)
    loadView()
  }, [loadView])

  useEffect(() => {
    void api.queue().then(setJobs)
    return onCoreEvent((e) => {
      if (e.type === 'scenes' || e.type === 'tree') loadView()
      if (e.type === 'queue') {
        setJobs(e.jobs)
        if (!e.jobs.some((j) => j.status === 'running')) setProgress(null)
      }
      if (e.type === 'progress') setProgress({ step: e.step, steps: e.steps })
      if (e.type === 'notice' && e.level === 'error') setError(e.message)
      if (e.type === 'notice' && e.level === 'info') notice(e.message)
      if (e.type === 'imagesChanged') loadView()
    })
  }, [loadView, notice])

  const reserved = view?.scenes.reduce((n, s) => n + s.reserved, 0) ?? 0
  const generate = useCallback(() => {
    if (ui.presetId === null) return
    setError(null)
    api.generateReserved(ui.presetId).catch((e: unknown) => setError((e as Error).message))
  }, [ui.presetId])

  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent): void => {
      if (isShortcut(e, 'generate')) {
        e.preventDefault()
        generate()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [generate, active])

  const detail = view?.scenes.find((s) => s.id === detailId) ?? null
  const quick = view?.scenes.find((s) => s.id === quickId) ?? null
  const panel = ext && ui.presetId !== null && loaded && (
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
  const imageMenu = (img: ImageRecord, e: React.MouseEvent): void => setMenu({ image: img, x: e.clientX, y: e.clientY })

  return (
    <div className="mode-layout">
      <Wing
        side="left"
        label="베이스 프롬프트"
        width={ui.leftW}
        collapsed={ui.leftCollapsed}
        onResize={(leftW) => setUi((u) => ({ ...u, leftW }))}
        onToggle={() => setUi((u) => ({ ...u, leftCollapsed: !u.leftCollapsed }))}
      >
        {ui.presetId === null || !loaded ? (
          <div className="wing-empty muted">위에서 프리셋을 고르면 그 프리셋의 베이스 프롬프트와 파라미터가 여기에 표시됩니다.</div>
        ) : (
          <PromptWing
            ws={ws}
            active={active}
            update={update}
            account={account}
            settings={settings}
            ext={ext}
            onExt={(k) => {
              if (ext === k) {
                setExt(null)
                setWide(false)
              } else setExt(k)
            }}
            count={Math.max(1, reserved)}
            setCount={() => {}}
            showCount={false}
            generateLabel={`예약 ${reserved}장 생성`}
            canGenerate={reserved > 0}
            onGenerate={generate}
            jobs={jobs}
            progress={progress}
            {...(ui.presetId !== null ? { scenePresetId: ui.presetId } : {})}
            selected={null}
            onUseSeed={() => {}}
            topExtra={
              <div className="preset-base-head">
                <strong>베이스 프롬프트</strong>
                <button
                  className="ghost"
                  title="메인 모드의 프롬프트 칸, 네거티브, 캐릭터, 파라미터를 이 프리셋에 복사합니다"
                  onClick={() =>
                    ui.presetId !== null &&
                    api.importMain(ui.presetId).then(reload, (e: unknown) => setError((e as Error).message))
                  }
                >
                  현재 메인 프롬프트 불러오기
                </button>
              </div>
            }
          />
        )}
      </Wing>

      {panel && !wide && (
        <Wing
          side="left"
          label="확장"
          className="ext-wing"
          width={ui.extW}
          collapsed={false}
          minWidth={300}
          onResize={(extW) => setUi((u) => ({ ...u, extW }))}
          onToggle={() => setExt(null)}
        >
          {panel}
        </Wing>
      )}

      <main className="center scene-center">
        <div className="scene-top">
          <PresetPicker presetId={ui.presetId} onPick={(presetId) => setUi((u) => ({ ...u, presetId }))} />
          {loaded && ws.source && (
            <span className="source-on" title="베이스 프롬프트에 넣은 이미지가 모든 씬의 생성에 쓰입니다">
              {ws.source.maskPath ? (ws.source.region ? '세부 인페인트' : '인페인팅') : 'I2I'} 적용 중
              <button className="icon" onClick={() => update((w) => ({ ...w, source: undefined }))} title="소스 빼기" aria-label="소스 빼기">
                ×
              </button>
            </span>
          )}
        </div>
        {panel && wide ? (
          panel
        ) : !view ? (
          <p className="muted empty">프리셋을 고르거나 새로 만드세요.</p>
        ) : detail ? (
          <SceneDetail
            key={detail.id}
            scene={detail}
            presetWs={ws}
            columns={ui.detailColumns}
            onColumns={(detailColumns) => setUi((u) => ({ ...u, detailColumns }))}
            formWidth={ui.detailFormW}
            onFormWidth={(detailFormW) => setUi((u) => ({ ...u, detailFormW }))}
            onBack={() => setDetailId(null)}
            onImageMenu={imageMenu}
            onError={setError}
            onNotice={notice}
          />
        ) : (
          <SceneGrid
            presetId={view.preset.id}
            folderId={view.preset.folderId}
            scenes={view.scenes}
            columns={ui.columns}
            onColumns={(columns) => setUi((u) => ({ ...u, columns }))}
            ratio={ui.ratio}
            onRatio={(ratio) => setUi((u) => ({ ...u, ratio }))}
            onOpen={setDetailId}
            onQuickEdit={setQuickId}
            onError={setError}
            onNotice={notice}
            onPresetImported={(presetId) => setUi((u) => ({ ...u, presetId }))}
            jobs={jobs}
            turns={settings.sceneTurns}
          />
        )}
      </main>
      {quick && view && (
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setQuickId(null)}>
          <div className="scene-quick-modal" role="dialog" aria-label="씬 편집">
            <SceneDetail
              key={quick.id}
              scene={quick}
              presetWs={ws}
              columns={ui.detailColumns}
              onColumns={(detailColumns) => setUi((u) => ({ ...u, detailColumns }))}
              formWidth={ui.detailFormW}
              onFormWidth={(detailFormW) => setUi((u) => ({ ...u, detailFormW }))}
              onBack={() => setQuickId(null)}
              backLabel="닫기"
              onImageMenu={imageMenu}
              onError={setError}
              onNotice={notice}
            />
          </div>
        </div>
      )}

      {menu && (
        <ImageMenu
          target={targetOf(menu.image)}
          x={menu.x}
          y={menu.y}
          presetId={ui.presetId}
          onClose={() => setMenu(null)}
          onMetadata={() => {
            api.metadataOf(menu.image.id).then(setMeta, (e: unknown) => setError((e as Error).message))
          }}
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
