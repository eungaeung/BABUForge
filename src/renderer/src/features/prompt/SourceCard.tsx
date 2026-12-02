import { help } from '../../help/content'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Brush, Eraser, GripVertical, Maximize, PictureInPicture2, Scan, X } from 'lucide-react'
import type { Workspace } from '@shared/workspace'
import { detailSize } from '@shared/references'
import { fitResolution } from '@shared/nai/resolution'
import { api, appFileThumbUrl, openMaskEditor } from '../../api'
import { useLocal } from '../../hooks/useLocal'

type Update = (fn: (ws: Workspace) => Workspace) => void

/** How far the card must be dragged before it comes out of the wing. */
const TEAR_OFF_PX = 24

/**
 * The I2I / inpainting source of this prompt: a compact card at the top of the prompt wing. Drag
 * it by the grip (or press the float button) to float it over the window; it stays where it was
 * left until it is put back.
 */
export function SourceCard({ ws, update, active, workspaceKey }: { ws: Workspace; update: Update; active: boolean; workspaceKey: string }): React.JSX.Element | null {
  const src = ws.source
  const [size, setSize] = useState<{ width: number; height: number } | null>(null)
  const [float, setFloat] = useLocal('babu.sourceCard', { on: false, x: 480, y: 120 })
  const drag = useRef<{ x: number; y: number; dx: number; dy: number; moved: boolean } | null>(null)
  useEffect(() => {
    if (!src) return
    api.sourceFromImage({ path: src.path }).then((r) => setSize({ width: r.width, height: r.height }), () => setSize(null))
  }, [src?.path])
  if (!src) return null

  const set = (patch: Partial<NonNullable<Workspace['source']>>): void => update((w) => (w.source ? { ...w, source: { ...w.source, ...patch } } : w))
  const inpaint = !!src.maskPath
  const scenes = workspaceKey !== 'main'
  // Scene inpainting always runs at the picture's size.
  const ownSize = scenes && inpaint
  const region = inpaint ? src.region : undefined
  const target = region ? detailSize(region.w, region.h) : null
  const clampPos = (x: number, y: number): { x: number; y: number } => ({
    x: Math.max(0, Math.min(window.innerWidth - 120, x)),
    y: Math.max(0, Math.min(window.innerHeight - 60, y))
  })

  const grip = (
    <button
      className="icon source-grip"
      title={float.on ? '끌어서 옮기기' : '끌어서 밖으로 빼 띄우기'}
      aria-label="카드 옮기기"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        const card = e.currentTarget.closest('.source-card')!.getBoundingClientRect()
        drag.current = { x: e.clientX, y: e.clientY, dx: e.clientX - card.left, dy: e.clientY - card.top, moved: false }
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d) return
        if (!float.on && Math.hypot(e.clientX - d.x, e.clientY - d.y) < TEAR_OFF_PX) return
        d.moved = true
        setFloat({ on: true, ...clampPos(e.clientX - d.dx, e.clientY - d.dy) })
      }}
      onPointerUp={() => (drag.current = null)}
    >
      <GripVertical size={14} />
    </button>
  )

  const card = (
    <div className={float.on ? 'source-card floating' : 'source-card'} style={float.on ? { left: float.x, top: float.y } : undefined}>
      <div className="source-thumbs">
        <img src={appFileThumbUrl(src.path, 160)} alt="" />
        {src.maskPath && <img className="source-mask" src={appFileThumbUrl(src.maskPath, 160)} alt="" />}
      </div>
      <div className="source-body">
        <div className="source-head">
          {grip}
          <strong>{region ? '세부 인페인트' : inpaint ? '인페인팅' : 'I2I'}</strong>
          <span className="spacer" />
          {!region && !ownSize && size && (size.width !== ws.params.width || size.height !== ws.params.height) && (
            <button
              className="icon"
              title={`소스 해상도로 (${size.width}×${size.height}): 생성 해상도를 소스 비율에 맞춥니다 (64 배수)`}
              aria-label="소스 해상도로"
              onClick={() => update((w) => ({ ...w, params: { ...w.params, ...fitResolution(size.width, size.height) } }))}
            >
              <Maximize size={15} />
            </button>
          )}
          <button className="icon" title={inpaint ? '마스크 다시 그리기' : '인페인팅으로 (마스크 그리기)'} aria-label={inpaint ? '마스크 다시 그리기' : '인페인팅으로'} onClick={() => openMaskEditor(src.path, workspaceKey)}>
            <Brush size={15} />
          </button>
          {inpaint && (
            <button className="icon" title="마스크 빼기 (I2I로)" aria-label="마스크 빼기" onClick={() => set({ maskPath: undefined, region: undefined })}>
              <Eraser size={15} />
            </button>
          )}
          <button
            className={float.on ? 'icon on' : 'icon'}
            title={float.on ? '프롬프트 날개로 되돌리기' : '띄워 두기'}
            aria-label={float.on ? '제자리로' : '띄워 두기'}
            onClick={() => setFloat((f) => ({ ...f, on: !f.on }))}
          >
            <PictureInPicture2 size={15} />
          </button>
          <button className="icon" onClick={() => update((w) => ({ ...w, source: undefined }))} aria-label="소스 빼기" title="소스 빼기">
            <X size={15} />
          </button>
        </div>
        <label {...help(inpaint ? 'source.inpaint' : 'source.strength')} className="source-slider">
          <span>{inpaint ? '인페인트 강도' : '강도'}</span>
          <input type="range" min={0.01} max={inpaint ? 1 : 0.99} step={0.01} value={src.strength} onChange={(e) => set({ strength: Number(e.target.value) })} />
          <span className="num">{src.strength.toFixed(2)}</span>
        </label>
        {!inpaint && (
          <label {...help('source.noise')} className="source-slider">
            <span>노이즈</span>
            <input type="range" min={0} max={0.99} step={0.01} value={src.noise} onChange={(e) => set({ noise: Number(e.target.value) })} />
            <span className="num">{src.noise.toFixed(2)}</span>
          </label>
        )}
        {scenes && <div className="source-region muted">빼기 전까지 모든 씬의 생성에 쓰입니다{ownSize && !region ? ' (크기는 이 이미지를 따름)' : ''}.</div>}
        {region && target && (
          <div className="source-region muted">
            <Scan size={13} aria-hidden /> 영역 {region.w}×{region.h} → {target.width}×{target.height}로 그려 원본에 합침
            <button {...help('mask.dropRegion')} className="link" onClick={() => set({ region: undefined })}>
              영역 빼기
            </button>
          </div>
        )}
      </div>
    </div>
  )

  if (!float.on) return card
  return (
    <>
      <div className="source-placeholder muted">
        {region ? '세부 인페인트' : inpaint ? '인페인팅' : 'I2I'} 카드를 띄워 두었습니다.
        <button className="link" onClick={() => setFloat((f) => ({ ...f, on: false }))}>
          제자리로
        </button>
      </div>
      {active && createPortal(card, document.body)}
    </>
  )
}
