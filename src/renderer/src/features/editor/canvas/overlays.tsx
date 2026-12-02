import { useRef } from 'react'
import { Eraser, FlipHorizontal2, FlipVertical2, PaintBucket, RotateCw, SquareDashed, X } from 'lucide-react'
import { useShortcutText } from '../../../shortcuts'
import { fontOf, type PaintTool } from '../paint'
import type { Pt, TextStyle } from './model'
import type { FloatBox, FloatingTools } from './useFloating'
import type { SelectionTools } from './useSelection'

/** What every SVG over the picture needs to lie exactly on it. */
export interface SvgProps {
  style: React.CSSProperties
  viewBox: string
  'aria-hidden': boolean
}

/** Distance of the rotate grip from the top edge of a lifted piece, in screen pixels. */
const ROTATE_GRIP = 28
/** Pieces at least this tall on screen have the grip inside, where it stays in view; smaller ones above. */
const GRIP_INSIDE = 160

/** Frame of a lifted piece with the grip that turns it. */
export function FloatFrame(p: { svg: SvgProps; box: FloatBox; zoom: number; toImage: (e: React.PointerEvent) => Pt; onTurn: FloatingTools['turnTo'] }): React.JSX.Element {
  const rotating = useRef(false)
  const { box, zoom } = p
  const cx = box.x + box.w / 2
  const gripY = box.y + (box.h * zoom >= GRIP_INSIDE ? ROTATE_GRIP : -ROTATE_GRIP) / zoom
  return (
    <svg className="paint-selection" {...p.svg}>
      <g transform={`rotate(${box.angle} ${cx} ${box.y + box.h / 2})`}>
        <rect x={box.x} y={box.y} width={box.w} height={box.h} />
        <line className="float-stem" x1={cx} x2={cx} y1={box.y} y2={gripY} />
        <circle
          className="warp-handle"
          cx={cx}
          cy={gripY}
          r={7 / zoom}
          onPointerDown={(e) => {
            if (e.button !== 0) return
            e.currentTarget.setPointerCapture(e.pointerId)
            rotating.current = true
          }}
          // Shift snaps to 15°.
          onPointerMove={(e) => rotating.current && p.onTurn(p.toImage(e), e.shiftKey)}
          onPointerUp={() => (rotating.current = false)}
          onPointerCancel={() => (rotating.current = false)}
        />
      </g>
    </svg>
  )
}

/** Buttons for a lifted piece. */
export function FloatBar({ box, float }: { box: FloatBox; float: FloatingTools }): React.JSX.Element {
  return (
    <div className="paint-selbar">
      <span title="끌어서 옮기기 · Ctrl+휠 크기 · Alt+휠이나 둥근 손잡이로 회전 (Shift 15°씩)">
        크기 {Math.round(box.scale * 100)}% · {box.angle}°
      </span>
      <button className="ghost small-btn" onClick={() => float.turnBy(90)} title="90° 돌리기" aria-label="90° 돌리기">
        <RotateCw size={14} />
      </button>
      <button className="ghost small-btn" onClick={() => float.flip('flipX')} title="좌우 뒤집기" aria-label="좌우 뒤집기">
        <FlipHorizontal2 size={14} />
      </button>
      <button className="ghost small-btn" onClick={() => float.flip('flipY')} title="상하 뒤집기" aria-label="상하 뒤집기">
        <FlipVertical2 size={14} />
      </button>
      <button className="ghost small-btn" onClick={float.place}>
        놓기 (Enter)
      </button>
    </div>
  )
}

/** Outline of the selection, or of the one being dragged. */
export function SelectionOutline({ svg, tools, tool }: { svg: SvgProps; tools: SelectionTools; tool: PaintTool }): React.JSX.Element | null {
  const { selection, outline } = tools
  const toPoints = (pts: Pt[]): string => pts.map((p) => `${p.x},${p.y}`).join(' ')
  if (!selection && !outline) return null
  return (
    <svg className="paint-selection" {...svg}>
      {!outline ? (
        <path d={selection!.loops.map((l) => `M${toPoints(l)}Z`).join('')} fillRule={selection!.rule} />
      ) : tool === 'rect' ? (
        <polygon points={toPoints(outline)} />
      ) : (
        <polyline points={toPoints(outline)} />
      )}
    </svg>
  )
}

/** Buttons for the selection. */
export function SelectionBar(p: { onFill: () => void; onClear: () => void; onInvert: () => void; onDrop: () => void }): React.JSX.Element {
  const keys = useShortcutText()
  return (
    <div className="paint-selbar">
      <span>선택 영역</span>
      <button className="ghost small-btn" onClick={p.onFill} title="브러시 색으로 채움">
        <PaintBucket size={14} aria-hidden /> 채우기
      </button>
      <button className="ghost small-btn" onClick={p.onClear} title="맨 아래 레이어는 원본으로, 위 레이어는 투명하게">
        <Eraser size={14} aria-hidden /> 지우기
      </button>
      <button className="ghost small-btn" onClick={p.onInvert} title={keys.title('고른 곳과 고르지 않은 곳 바꾸기', 'selection.invert')}>
        <SquareDashed size={14} aria-hidden /> 반전
      </button>
      <button className="ghost small-btn" onClick={p.onDrop} title={['Esc', keys.key('selection.drop')].filter(Boolean).join(' / ')}>
        <X size={14} aria-hidden /> 선택 해제
      </button>
    </div>
  )
}

/** Box where text is typed, in the look it will have. */
export function TextEntry(p: {
  at: { sx: number; sy: number; layer?: number }
  text: string
  onText: (text: string) => void
  style: TextStyle
  zoom: number
  onCommit: () => void
  onCancel: () => void
}): React.JSX.Element {
  return (
    <div className="text-entry" style={{ left: p.at.sx, top: p.at.sy }}>
      <textarea
        autoFocus
        value={p.text}
        placeholder="글자 입력 (Ctrl+Enter로 넣기, Esc 취소)"
        onChange={(e) => p.onText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.ctrlKey) p.onCommit()
          if (e.key === 'Escape') p.onCancel()
        }}
        style={{
          font: fontOf({ ...p.style, size: Math.max(12, Math.min(48, p.style.size * p.zoom)) }),
          letterSpacing: `${p.style.spacing * p.zoom}px`,
          color: p.style.color,
          writingMode: p.style.vertical ? 'vertical-rl' : undefined
        }}
      />
      <div className="row">
        <button onClick={p.onCommit}>{p.at.layer === undefined ? '넣기 (새 레이어)' : p.text.trim() ? '고치기' : '글자 지우기'}</button>
        <button className="ghost" onClick={p.onCancel}>
          취소
        </button>
      </div>
    </div>
  )
}
