import { useRef, useState } from 'react'
import { defaultCenter, GRID_STEPS, sanitizeCenter, type CharacterCenter } from '@shared/nai/params'

export interface PositionMarker {
  key: string
  label: string
  center?: CharacterCenter
}

interface Props {
  width: number
  height: number
  markers: PositionMarker[]
  /** V4.5: markers land on the 5×5 grid. V5: anywhere (arrow keys nudge by 0.01). */
  snap: boolean
  onChange: (key: string, center: CharacterCenter) => void
}

/**
 * Where each character stands in the picture. Drag a numbered marker; on V4.5 it snaps to
 * NovelAI's 5×5 grid. Click a marker and use the arrow keys to move it one step.
 */
export function PositionEditor({ width, height, markers, snap, onChange }: Props): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<string | null>(null)
  const [focus, setFocus] = useState<string | null>(null)
  const [live, setLive] = useState<CharacterCenter | null>(null)

  const at = (e: React.PointerEvent): CharacterCenter => {
    const r = box.current!.getBoundingClientRect()
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }
  }
  const commit = (key: string, c: CharacterCenter): void => {
    const fixed = sanitizeCenter(c, snap)
    if (fixed) onChange(key, fixed)
  }
  const nudge = (key: string, cur: CharacterCenter, dx: number, dy: number): void => {
    if (snap) {
      const step = (v: number, d: number): number => {
        const i = GRID_STEPS.findIndex((s) => Math.abs(s - v) < 0.001)
        return GRID_STEPS[Math.max(0, Math.min(GRID_STEPS.length - 1, (i < 0 ? 2 : i) + d))]!
      }
      onChange(key, { x: step(cur.x, dx), y: step(cur.y, dy) })
    } else commit(key, { x: cur.x + dx * 0.01, y: cur.y + dy * 0.01 })
  }

  return (
    <div className="pos-editor">
      <div className="pos-box" ref={box} style={{ aspectRatio: `${width} / ${height}`, maxWidth: Math.round((260 * width) / height) }}>
        {/* Grid lines between the five columns and rows. */}
        {[0.2, 0.4, 0.6, 0.8].map((v) => (
          <span key={`v${v}`} className="pos-line v" style={{ left: `${v * 100}%` }} />
        ))}
        {[0.2, 0.4, 0.6, 0.8].map((v) => (
          <span key={`h${v}`} className="pos-line h" style={{ top: `${v * 100}%` }} />
        ))}
        {markers.map((m, i) => {
          const c = drag === m.key && live ? live : (m.center ?? defaultCenter(i, markers.length, snap))
          return (
            <button
              key={m.key}
              className={focus === m.key ? 'pos-marker focus' : 'pos-marker'}
              style={{ left: `${c.x * 100}%`, top: `${c.y * 100}%` }}
              title={`${m.label} (${c.x.toFixed(2)}, ${c.y.toFixed(2)})`}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId)
                setDrag(m.key)
                setFocus(m.key)
                setLive(m.center ?? defaultCenter(i, markers.length, snap))
              }}
              onPointerMove={(e) => {
                if (drag !== m.key) return
                const p = at(e)
                setLive(snap ? p : sanitizeCenter(p, false)!)
              }}
              onPointerUp={(e) => {
                if (drag !== m.key) return
                setDrag(null)
                setLive(null)
                commit(m.key, at(e))
              }}
              onKeyDown={(e) => {
                const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
                if (!d) return
                e.preventDefault()
                nudge(m.key, m.center ?? defaultCenter(i, markers.length, snap), d[0]!, d[1]!)
              }}
            >
              {i + 1}
            </button>
          )
        })}
      </div>
      <ol className="pos-legend">
        {markers.map((m) => (
          <li key={m.key} className={focus === m.key ? 'focus' : ''}>
            {m.label || '(이름 없음)'}
          </li>
        ))}
      </ol>
      <small className="muted">
        번호를 끌어 위치를 정합니다{snap ? ' (V4.5는 5×5 칸에 맞춰짐)' : ''}. 번호를 누르고 방향키로 한 칸씩 옮길 수 있습니다.
      </small>
    </div>
  )
}
