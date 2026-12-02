import { help } from '../../help/content'
import type { AccountResponse, ImageRecord, QueueJob } from '@shared/api'
import type { AppSettings } from '@shared/settings'
import type { Workspace } from '@shared/workspace'
import { estimateCost, FREE_MISS_TEXT } from '@shared/nai/cost'
import { capsOf } from '@shared/nai/models'
import { FinalPrompt, TokenMeter } from '../../components/TokenMeter'
import { QueuePanel } from '../../components/QueuePanel'
import { FindBar } from './FindBar'
import { setWarning, showError } from '../../components/notices'
import { api, droppedImage, isImageDrag, onCoreEvent } from '../../api'
import { fitResolution } from '@shared/nai/resolution'
import { detailSize, refsAllowed } from '@shared/references'
import { ListOrdered } from 'lucide-react'
import { encodingKey, MAX_VIBES, vibesAllowed, type VibeItem } from '@shared/vibes'

/** The vibes that are on, kept fresh when the vibe list changes (encodings, settings). */
function useVibeInfo(ids: number[]): VibeItem[] {
  const [items, setItems] = useState<VibeItem[]>([])
  const key = ids.join(',')
  useEffect(() => {
    const load = (): void => {
      if (!ids.length) return setItems([])
      void api.vibes(ids).then(setItems, () => setItems([]))
    }
    load()
    return onCoreEvent((e) => {
      if (e.type === 'tree' && e.kind === 'vibe') load()
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return items
}
import { useEffect, useState, useRef } from 'react'

/**
 * The size a request is sent at. 세부 인페인트 enlarges its region; inpainting in a scene preset
 * uses the source picture's size; everything else uses the parameters.
 */
function useRequestSize(ws: Workspace, scenes: boolean): { width: number; height: number } {
  const src = ws.source
  const [picture, setPicture] = useState<{ path: string; width: number; height: number } | null>(null)
  const path = scenes && src?.maskPath && !src.region ? src.path : null
  useEffect(() => {
    if (!path) return
    api.sourceFromImage({ path }).then((r) => setPicture({ path, width: r.width, height: r.height }), () => setPicture(null))
  }, [path])
  if (src?.maskPath && src.region) return detailSize(src.region.w, src.region.h)
  if (path && picture?.path === path) return fitResolution(picture.width, picture.height)
  return { width: ws.params.width, height: ws.params.height }
}

/** Time left until `until`, ticking every second. */
function WaitLeft({ until }: { until: number }): React.JSX.Element {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  const s = Math.max(0, Math.round((until - now) / 1000))
  const text = s >= 3600 ? `${Math.floor(s / 3600)}시간 ${Math.floor((s % 3600) / 60)}분` : s >= 60 ? `${Math.floor(s / 60)}분 ${s % 60}초` : `${s}초`
  return <> · {text} 남음 </>
}

/** Character → reference links, kept fresh when the reference tree changes. */
function useRefLinks(): { characterId: number; refId: number }[] {
  const [links, setLinks] = useState<{ characterId: number; refId: number }[]>([])
  useEffect(() => {
    const load = (): void => void api.refLinks().then(setLinks, () => setLinks([]))
    load()
    return onCoreEvent((e) => {
      if (e.type === 'tree' && (e.kind === 'reference' || e.kind === 'character')) load()
    })
  }, [])
  return links
}

import { isShortcut, useShortcutText } from '../../shortcuts'
import { BlocksEditor } from './BlocksEditor'
import { SourceCard } from './SourceCard'
import { ParamsList } from './ParamsList'
import { EXT_LABEL, type ExtKind } from '../ext/ExtPanels'

interface Props {
  ws: Workspace
  update: (fn: (ws: Workspace) => Workspace) => void
  account: AccountResponse
  settings: AppSettings
  ext: ExtKind | null
  onExt: (kind: ExtKind) => void
  count: number
  setCount: (n: number) => void
  onGenerate: () => void
  jobs: QueueJob[]
  progress: { step: number; steps: number } | null
  /** The page is showing. Warnings about this wing appear only then. */
  active?: boolean
  /** Image shown in the preview, for the info line. */
  selected: ImageRecord | null
  onUseSeed: (seed: number) => void
  /** Shown above the prompt blocks (scene mode: "현재 메인 프롬프트 불러오기"). */
  topExtra?: React.ReactNode
  /** Scene page: the preset, so find & replace can reach every scene. */
  scenePresetId?: number
  /** Scene mode hides the batch counter and generates the reservations instead. */
  showCount?: boolean
  generateLabel?: string
  /** False disables the generate button for a mode-specific reason. */
  canGenerate?: boolean
}

/** Left wing shared by the generation modes: prompt blocks, parameters, and a fixed bottom bar. */
export function PromptWing(p: Props): React.JSX.Element {
  const { ws, update } = p
  const keys = useShortcutText()
  const [queueOpen, setQueueOpen] = useState(false)
  const [findOpen, setFindOpen] = useState(false)
  const [sourceDrop, setSourceDrop] = useState(false)
  // Batch count while typing (empty is allowed until the field loses focus).
  const [countText, setCountText] = useState<string | null>(null)
  const wingRef = useRef<HTMLDivElement>(null)
  const waitingCount = p.jobs.filter((j) => j.status === 'pending' || j.status === 'running').length
  const params = ws.params
  const linked = useRefLinks()
  const vibeInfo = useVibeInfo(ws.vibeIds)
  const vibesOn = vibesAllowed(params.model) ? vibeInfo : []
  const refCount = new Set([...ws.referenceIds, ...linked.filter((l) => ws.characterIds.includes(l.characterId)).map((l) => l.refId)]).size
  const size = useRequestSize(ws, p.scenePresetId !== undefined)
  const estimate = estimateCost(
    {
      model: params.model,
      width: size.width,
      height: size.height,
      steps: params.steps,
      count: p.count,
      refCount: refsAllowed(params.model, !!ws.source?.maskPath) ? refCount : 0,
      vibeCount: vibesOn.length,
      vibeEncodes: vibesOn.filter((v) => !v.encoded.includes(encodingKey(params.model, v.infoExtracted))).length,
      ...(ws.source ? { strength: ws.source.maskPath ? 1 : ws.source.strength } : {})
    },
    p.account.subscription ?? null
  )
  const blocked = p.settings.freeOnly && !estimate.free
  const running = p.jobs.some((j) => j.status === 'running' || j.status === 'pending')
  const active = p.jobs.find((j) => j.status === 'running')
  const failed = [...p.jobs].reverse().find((j) => j.status === 'failed')
  const max = capsOf(params.model).maxCharacters
  const costText = estimate.free
    ? estimate.usesGauge
      ? '무료 (V5 Opus 게이지 차감)'
      : '무료 (Opus 무료 범위)'
    : `예상 ${estimate.total.toLocaleString()} Anlas${estimate.refCost ? ` (레퍼런스 ${estimate.refCost})` : ''}${estimate.vibeCost ? ` (바이브 ${estimate.vibeCost})` : ''}`
  const whyPaid = estimate.free ? '' : estimate.misses.map((m) => FREE_MISS_TEXT[m]).join(', ')
  // Short form inside the generate button; the full line is its tooltip.
  const costShort = estimate.free ? '무료' : `${estimate.total.toLocaleString()} Anlas`
  const costTitle = `${costText}${whyPaid ? ` · 무료가 아닌 이유: ${whyPaid}` : ''}`

  // Failed jobs and the "not free" block go to the notice cards at the bottom right.
  useEffect(() => {
    if (failed?.error) showError(failed.error, `job-${failed.id}`)
  }, [failed?.id, failed?.error])
  const warnKey = `blocked-${p.scenePresetId ?? 'main'}`
  const warning = blocked && (p.active ?? true) && p.account.tokenStatus === 'ok' ? `무료 범위가 아니라 보내지 않습니다 · ${whyPaid} (${costText}). 설정에서 "무료가 아니면 보내지 않기"를 끄면 Anlas를 써서 생성합니다.` : null
  useEffect(() => {
    setWarning(warnKey, warning)
  }, [warnKey, warning])
  useEffect(() => () => setWarning(warnKey, null), [warnKey])

  return (
    <div
      className="prompt-wing"
      ref={wingRef}
      onKeyDownCapture={(e) => {
        if (isShortcut(e.nativeEvent, 'find')) {
          e.preventDefault()
          setFindOpen(true)
        }
      }}
    >
      {findOpen && (
        <FindBar ws={ws} update={update} root={() => wingRef.current?.querySelector('.pw-scroll') ?? null} {...(p.scenePresetId !== undefined ? { scenePresetId: p.scenePresetId } : {})} onClose={() => setFindOpen(false)} />
      )}
      <div
        className={sourceDrop ? 'pw-scroll drop-target' : 'pw-scroll'}
        onDragOver={(e) => {
          if (!isImageDrag(e)) return
          e.preventDefault()
          setSourceDrop(true)
        }}
        onDragLeave={(e) => e.currentTarget === e.target && setSourceDrop(false)}
        onDrop={(e) => {
          const img = droppedImage(e)
          setSourceDrop(false)
          if (!img) return
          e.preventDefault()
          void api.sourceFromImage(img).then((src) => update((w) => ({ ...w, source: { path: src.path, strength: w.source?.strength ?? 0.7, noise: w.source?.noise ?? 0 } })))
        }}
      >
        {sourceDrop && <div className="drop-hint">놓으면 I2I 소스로 씁니다</div>}
        {p.topExtra}
        {ws.source && <SourceCard ws={ws} update={update} active={p.active ?? true} workspaceKey={p.scenePresetId !== undefined ? `preset:${p.scenePresetId}` : 'main'} />}
        <BlocksEditor ws={ws} update={update} />
        <TokenMeter ws={ws} />
        <ParamsList params={params} update={(patch) => update((w) => ({ ...w, params: { ...w.params, ...patch } }))} />
        <FinalPrompt ws={ws} />
      </div>

      <div className="pw-bottom">
        {queueOpen && <QueuePanel jobs={p.jobs} onClose={() => setQueueOpen(false)} />}
        <div className="ext-tabs" role="tablist" aria-label="확장 패널">
          {(['character', 'fragment', 'reference', 'vibe'] as ExtKind[]).map((k) => (
            <button {...help(`ext.${k}`)} key={k} role="tab" aria-selected={p.ext === k} className={p.ext === k ? 'ext-tab active' : 'ext-tab'} onClick={() => p.onExt(k)}>
              {EXT_LABEL[k]}
              {k === 'reference' && refCount > 0 && <span className="badge">{refCount}</span>}
              {k === 'vibe' && ws.vibeIds.length > 0 && (
                <span className={vibesAllowed(params.model) ? 'badge' : 'badge off'} title={vibesAllowed(params.model) ? undefined : '이 모델에서는 보내지 않습니다'}>
                  {ws.vibeIds.length}/{MAX_VIBES}
                </span>
              )}
              {k === 'character' && ws.characterIds.length > 0 && (
                <span className="badge">
                  {ws.characterIds.length}/{max}
                </span>
              )}
            </button>
          ))}
        </div>

        <div {...help('main.preview')} className="image-info">
          {p.selected ? (
            <>
              <span>
                {p.selected.width}×{p.selected.height}
              </span>
              <span>
                시드{' '}
                <button className="link" title="이 시드로 고정" onClick={() => p.selected?.seed != null && p.onUseSeed(p.selected.seed)}>
                  {p.selected.seed ?? '-'}
                </button>
              </span>
            </>
          ) : (p.showCount ?? true) ? (
            <span className="muted">선택한 이미지 없음</span>
          ) : null}
          <span className="spacer" />
          <label {...help('main.freeOnly')} className="free-only" title="켜면 Anlas가 드는 생성은 보내지 않습니다 (설정과 같은 값)">
            <span className="switch">
              <input type="checkbox" checked={p.settings.freeOnly} onChange={(e) => void api.updateSettings({ freeOnly: e.target.checked }).catch((err: unknown) => showError((err as Error).message))} />
              <span />
            </span>
            무료만
          </label>
          <button {...help('main.queue')} className={queueOpen ? 'ghost queue-toggle on' : 'ghost queue-toggle'} onClick={() => setQueueOpen((o) => !o)} title="작업 목록: 순서 바꾸기, 취소, 다시 하기" aria-expanded={queueOpen}>
            <ListOrdered size={14} aria-hidden />
            작업{waitingCount ? <span className="badge">{waitingCount}</span> : null}
          </button>
        </div>

        <div className="gen-row">
          {(p.showCount ?? true) && (
            <div {...help('main.count')} className="counter">
              <button className="ghost" onClick={() => p.setCount(Math.max(1, p.count - 1))} aria-label="배치 수 감소">
                −
              </button>
              <input
                className="counter-input"
                inputMode="numeric"
                aria-label="배치 수"
                value={countText ?? String(p.count)}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => {
                  const t = e.target.value.replace(/\D/g, '').slice(0, 2)
                  setCountText(t)
                  const n = Number(t)
                  if (n >= 1) p.setCount(Math.min(99, n))
                }}
                onBlur={() => setCountText(null)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur()
                }}
              />
              <button className="ghost" onClick={() => p.setCount(Math.min(99, p.count + 1))} aria-label="배치 수 증가">
                +
              </button>
            </div>
          )}
          <button {...help(p.scenePresetId !== undefined ? 'scene.generate' : 'main.generate')}
            className="primary grow"
            onClick={p.onGenerate}
            disabled={blocked || p.account.tokenStatus !== 'ok' || p.canGenerate === false}
          >
            {p.generateLabel ?? '생성'}
            <span className={blocked ? 'gen-cost blocked' : 'gen-cost'} title={costTitle}>
              · {costShort}
            </span>
            {keys.key('generate') && <small>{keys.key('generate')}</small>}
          </button>
          {running && (
            <button {...help('main.stop')} className="danger" onClick={() => void api.cancel()}>
              중지
            </button>
          )}
        </div>

        {active && (
          <div className="status muted">
            {active.label} {active.done + 1}/{active.total}장{p.progress ? ` · 스텝 ${p.progress.step + 1}/${p.progress.steps}` : ''}
            {active.note ? ` · ${active.note}` : ''}
            {active.waitUntil && <WaitLeft until={active.waitUntil} />}
            {active.skippable && (
              <button {...help('main.skip')} className="link" onClick={() => void api.skipBreak()}>
                건너뛰기
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
