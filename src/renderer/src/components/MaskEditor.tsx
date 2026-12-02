import { help } from '../help/content'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Brush, Eraser, FlipHorizontal2, Lasso, Scan, ZoomIn, ZoomOut } from 'lucide-react'
import { detailSize, MIN_REGION, type SourceRegion } from '@shared/references'
import { fsFileUrl } from '../api'
import { isShortcut, useShortcutText } from '../shortcuts'

interface Props {
  /** Image to paint the mask over. */
  path: string
  /** `region` is set for 세부 인페인트. */
  onSave: (mask: Blob, region: SourceRegion | null) => void
  onClose: () => void
}

type Tool = 'brush' | 'lasso' | 'region'
type Pt = { x: number; y: number }

const MASK_RGB = [255, 42, 74] as const

/**
 * Inpainting mask editor. Painted areas (shown red) will be regenerated; they are saved as white
 * on black at the image size. The server snaps the mask to the model's 8×8 grid.
 *
 * 세부 인페인트: a rectangle ("영역") limits the request to that part of the image. It is drawn
 * enlarged up to the free size and pasted back, so small faces and hands get more detail.
 */
export function MaskEditor({ path, onSave, onClose }: Props): React.JSX.Element {
  const keys = useShortcutText()
  const mask = useRef<HTMLCanvasElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState(48)
  const [erase, setErase] = useState(false)
  const [tool, setTool] = useState<Tool>('brush')
  const [ready, setReady] = useState(false)
  const [region, setRegion] = useState<SourceRegion | null>(null)
  const [zoomed, setZoomed] = useState(false)
  const [transform, setTransform] = useState('')
  const [zoomK, setZoomK] = useState(1)
  const [lasso, setLasso] = useState<Pt[]>([])
  const [dragRect, setDragRect] = useState<{ a: Pt; b: Pt } | null>(null)
  const last = useRef<Pt | null>(null)
  // Drags read refs, not state: pointer moves may not have re-rendered by the time of pointerup.
  const dragRef = useRef<{ a: Pt; b: Pt } | null>(null)
  const lassoRef = useRef<Pt[]>([])
  const history = useRef<ImageData[]>([])

  const snapshot = (): void => {
    const c = mask.current!
    history.current.push(c.getContext('2d')!.getImageData(0, 0, c.width, c.height))
    if (history.current.length > 30) history.current.shift()
  }

  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
      if (isShortcut(e, 'undo')) {
        const prev = history.current.pop()
        if (prev) mask.current!.getContext('2d')!.putImageData(prev, 0, 0)
      }
      if (isShortcut(e, 'brush.smaller')) setSize((s) => Math.max(4, s - 8))
      if (isShortcut(e, 'brush.larger')) setSize((s) => Math.min(400, s + 8))
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])

  // Zoom onto the region: scale the frame so the region fills the stage.
  useLayoutEffect(() => {
    const s = stage.current
    const f = frame.current
    const c = mask.current
    if (!zoomed || !region || !s || !f || !c || !c.width) {
      setZoomK(1)
      return setTransform('')
    }
    const fw = f.offsetWidth
    const fh = f.offsetHeight
    const rx = (region.x / c.width) * fw
    const ry = (region.y / c.height) * fh
    const rw = (region.w / c.width) * fw
    const rh = (region.h / c.height) * fh
    const k = Math.min(s.clientWidth / rw, s.clientHeight / rh) * 0.94
    const tx = s.clientWidth / 2 - f.offsetLeft - k * (rx + rw / 2)
    const ty = s.clientHeight / 2 - f.offsetTop - k * (ry + rh / 2)
    setZoomK(k)
    setTransform(`translate(${tx}px, ${ty}px) scale(${k})`)
  }, [zoomed, region, ready])

  const pos = (e: React.PointerEvent): Pt => {
    const r = mask.current!.getBoundingClientRect()
    return { x: ((e.clientX - r.left) / r.width) * mask.current!.width, y: ((e.clientY - r.top) / r.height) * mask.current!.height }
  }
  const scale = (): number => (mask.current ? mask.current.width / mask.current.getBoundingClientRect().width : 1)

  const stroke = (from: Pt, to: Pt): void => {
    const ctx = mask.current!.getContext('2d')!
    ctx.save()
    ctx.globalCompositeOperation = erase ? 'destination-out' : 'source-over'
    ctx.strokeStyle = `rgb(${MASK_RGB.join(',')})`
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.lineWidth = size * scale()
    ctx.beginPath()
    ctx.moveTo(from.x, from.y)
    ctx.lineTo(to.x, to.y)
    ctx.stroke()
    ctx.restore()
  }

  const fillLasso = (pts: Pt[]): void => {
    if (pts.length < 3) return
    snapshot()
    const ctx = mask.current!.getContext('2d')!
    ctx.save()
    ctx.globalCompositeOperation = erase ? 'destination-out' : 'source-over'
    ctx.fillStyle = `rgb(${MASK_RGB.join(',')})`
    ctx.beginPath()
    ctx.moveTo(pts[0]!.x, pts[0]!.y)
    for (const p of pts.slice(1)) ctx.lineTo(p.x, p.y)
    ctx.closePath()
    ctx.fill()
    ctx.restore()
  }

  /** Painted ↔ unpainted. With a region, only inside it. */
  const invert = (): void => {
    const c = mask.current!
    snapshot()
    const ctx = c.getContext('2d')!
    const r = region ?? { x: 0, y: 0, w: c.width, h: c.height }
    const d = ctx.getImageData(r.x, r.y, r.w, r.h)
    for (let i = 0; i < d.data.length; i += 4) {
      const a = 255 - d.data[i + 3]!
      d.data[i] = MASK_RGB[0]
      d.data[i + 1] = MASK_RGB[1]
      d.data[i + 2] = MASK_RGB[2]
      d.data[i + 3] = a
    }
    ctx.putImageData(d, r.x, r.y)
  }

  const rectOf = (a: Pt, b: Pt): SourceRegion => {
    const c = mask.current!
    const x = Math.max(0, Math.round(Math.min(a.x, b.x)))
    const y = Math.max(0, Math.round(Math.min(a.y, b.y)))
    return { x, y, w: Math.min(c.width - x, Math.round(Math.abs(a.x - b.x))), h: Math.min(c.height - y, Math.round(Math.abs(a.y - b.y))) }
  }

  const save = (): void => {
    const m = mask.current!
    const out = document.createElement('canvas')
    out.width = m.width
    out.height = m.height
    const ctx = out.getContext('2d')!
    // Painted pixels → white, everything else → black. With a region, paint outside it is dropped.
    if (region) {
      ctx.beginPath()
      ctx.rect(region.x, region.y, region.w, region.h)
      ctx.clip()
    }
    ctx.drawImage(m, 0, 0)
    ctx.globalCompositeOperation = 'source-in'
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, out.width, out.height)
    ctx.globalCompositeOperation = 'destination-over'
    ctx.fillStyle = '#000000'
    ctx.fillRect(0, 0, out.width, out.height)
    out.toBlob((b) => b && onSave(b, region), 'image/png')
  }

  const canvasPct = (r: SourceRegion): React.CSSProperties => {
    const c = mask.current
    if (!c?.width) return {}
    return { left: `${(r.x / c.width) * 100}%`, top: `${(r.y / c.height) * 100}%`, width: `${(r.w / c.width) * 100}%`, height: `${(r.h / c.height) * 100}%` }
  }
  const shownRect = dragRect ? rectOf(dragRect.a, dragRect.b) : region
  const target = region ? detailSize(region.w, region.h) : null

  return (
    <div className="modal-backdrop mask-backdrop">
      <div className="mask-editor" role="dialog" aria-label="인페인팅 마스크">
        <div className="row spread wrap">
          <strong>인페인팅: 다시 그릴 곳을 칠하세요</strong>
          <div className="row wrap">
            <div className="segmented" role="toolbar" aria-label="마스크 도구">
              <button className={tool === 'brush' ? 'seg icon-btn active' : 'seg icon-btn'} onClick={() => setTool('brush')} title="붓으로 칠하기">
                <Brush size={15} aria-hidden /> 붓
              </button>
              <button className={tool === 'lasso' ? 'seg icon-btn active' : 'seg icon-btn'} onClick={() => setTool('lasso')} title="둘러싼 곳을 한 번에 칠하기">
                <Lasso size={15} aria-hidden /> 올가미
              </button>
              <button className={tool === 'region' ? 'seg icon-btn active' : 'seg icon-btn'} onClick={() => setTool('region')} title="세부 인페인트: 사각형 영역만 크게 다시 그려 원본에 합칩니다">
                <Scan size={15} aria-hidden /> 영역
              </button>
            </div>
            <div className="segmented">
              <button {...help('mask.paint')} className={!erase ? 'seg active' : 'seg'} onClick={() => setErase(false)}>
                칠하기
              </button>
              <button {...help('mask.erase')} className={erase ? 'seg icon-btn active' : 'seg icon-btn'} onClick={() => setErase(true)}>
                <Eraser size={14} aria-hidden /> 지우기
              </button>
            </div>
            <label {...help('mask.size')} className="row">
              <span className="muted">크기 {size}</span>
              <input type="range" min={4} max={400} value={size} onChange={(e) => setSize(Number(e.target.value))} />
            </label>
            <button className="ghost icon-btn" onClick={invert} disabled={!ready} title={region ? '영역 안에서 칠한 곳과 안 칠한 곳을 바꿉니다' : '칠한 곳과 안 칠한 곳을 바꿉니다'}>
              <FlipHorizontal2 size={15} aria-hidden /> 반전
            </button>
            <button {...help('mask.clear')}
              className="ghost"
              onClick={() => {
                const c = mask.current!
                snapshot()
                c.getContext('2d')!.clearRect(0, 0, c.width, c.height)
              }}
            >
              모두 지우기
            </button>
            <button className="ghost" onClick={onClose}>
              취소
            </button>
            <button {...help('mask.apply')} onClick={save} disabled={!ready}>
              마스크 적용
            </button>
          </div>
        </div>
        {region && target && (
          <div className="mask-region-bar">
            <span>
              세부 인페인트 영역 {region.w}×{region.h} → {target.width}×{target.height}로 키워 그린 뒤 원본에 합칩니다. 영역 밖에 칠한 곳은 빠집니다.
            </span>
            <button {...help('mask.zoom')} className="ghost small-btn" onClick={() => setZoomed((z) => !z)}>
              {zoomed ? <ZoomOut size={14} aria-hidden /> : <ZoomIn size={14} aria-hidden />} {zoomed ? '전체 보기' : '영역 크게 보기'}
            </button>
            <button {...help('mask.dropRegion')}
              className="ghost small-btn"
              onClick={() => {
                setRegion(null)
                setZoomed(false)
              }}
            >
              영역 빼기
            </button>
          </div>
        )}
        <div className="mask-stage" ref={stage}>
          <div className="mask-frame" ref={frame} style={transform ? { transform, transformOrigin: '0 0' } : undefined}>
            <img
              src={fsFileUrl(path)}
              alt=""
              onLoad={(e) => {
                const m = mask.current!
                m.width = e.currentTarget.naturalWidth
                m.height = e.currentTarget.naturalHeight
                setReady(true)
              }}
            />
            <canvas
              ref={mask}
              className={tool === 'brush' ? 'mask-canvas' : 'mask-canvas crosshair'}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId)
                const p = pos(e)
                if (tool === 'region') {
                  dragRef.current = { a: p, b: p }
                  return setDragRect(dragRef.current)
                }
                if (tool === 'lasso') {
                  lassoRef.current = [p]
                  return setLasso([p])
                }
                snapshot()
                stroke(p, p)
                last.current = p
              }}
              onPointerMove={(e) => {
                if (tool === 'region') {
                  if (dragRef.current) {
                    dragRef.current = { a: dragRef.current.a, b: pos(e) }
                    setDragRect(dragRef.current)
                  }
                  return
                }
                if (tool === 'lasso') {
                  if (lassoRef.current.length) {
                    lassoRef.current = [...lassoRef.current, pos(e)]
                    setLasso(lassoRef.current)
                  }
                  return
                }
                if (!last.current) return
                const p = pos(e)
                stroke(last.current, p)
                last.current = p
              }}
              onPointerUp={(e) => {
                const d = dragRef.current
                if (tool === 'region' && d) {
                  const r = rectOf(d.a, pos(e))
                  dragRef.current = null
                  setDragRect(null)
                  if (r.w >= MIN_REGION && r.h >= MIN_REGION) {
                    setRegion(r)
                    setTool('brush')
                  }
                }
                if (tool === 'lasso' && lassoRef.current.length) {
                  fillLasso([...lassoRef.current, pos(e)])
                  lassoRef.current = []
                  setLasso([])
                }
                last.current = null
              }}
            />
            {lasso.length > 1 && mask.current && (
              <svg className="mask-overlay" viewBox={`0 0 ${mask.current.width} ${mask.current.height}`} preserveAspectRatio="none">
                <polyline points={lasso.map((p) => `${p.x},${p.y}`).join(' ')} fill="rgba(255,42,74,0.25)" stroke="#fff" strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />
              </svg>
            )}
            {shownRect && <div className={dragRect ? 'mask-region dragging' : 'mask-region'} style={{ ...canvasPct(shownRect), outlineWidth: 2 / zoomK }} />}
          </div>
        </div>
        <small className="muted">
          {keys.title('되돌리기', 'undo')} · 브러시 {keys.title('작게', 'brush.smaller')} / {keys.title('크게', 'brush.larger')} · 닫기 (Esc). 칠한 곳만 새로 그리고 나머지는 원본을 유지합니다. "영역"으로 사각형을 고르면 그 부분만 크게 다시 그려 원본에 합칩니다(세부 인페인트, 무료 크기 안).
        </small>
      </div>
    </div>
  )
}
