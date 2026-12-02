import { useRef } from 'react'
import { meshPoint, type WarpPoint, type WarpSpec } from '@shared/image-warp'

interface Props {
  spec: WarpSpec
  /** The part of the picture being warped, in pixels. */
  area: { x: number; y: number; w: number; h: number }
  zoom: number
  /** Picture position of a pointer event. */
  toImage: (e: { clientX: number; clientY: number }) => { x: number; y: number }
  onChange: (spec: WarpSpec) => void
}

/** Steps each mesh cell's outline is drawn with. */
const LINE_STEPS = 8

/** Drag handles of a warp, drawn in picture coordinates (inside an SVG that follows the zoom). */
export function WarpOverlay({ spec, area, zoom, toImage, onChange }: Props): React.JSX.Element | null {
  const dragging = useRef(false)
  const px = ([x, y]: WarpPoint): [number, number] => [area.x + x * area.w, area.y + y * area.h]
  const side = Math.min(area.w, area.h)

  const handle = (key: string | number, at: WarpPoint, move: (to: WarpPoint) => void, label: string): React.JSX.Element => {
    const [cx, cy] = px(at)
    return (
      <circle
        key={key}
        className="warp-handle"
        cx={cx}
        cy={cy}
        r={7 / zoom}
        aria-label={label}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          e.stopPropagation()
          e.currentTarget.setPointerCapture(e.pointerId)
          dragging.current = true
        }}
        onPointerMove={(e) => {
          if (!dragging.current) return
          const p = toImage(e)
          move([(p.x - area.x) / area.w, (p.y - area.y) / area.h])
        }}
        onPointerUp={() => (dragging.current = false)}
        onPointerCancel={() => (dragging.current = false)}
      />
    )
  }

  if (spec.kind === 'mesh') {
    const line = (along: (t: number) => WarpPoint, cells: number): string =>
      Array.from({ length: cells * LINE_STEPS + 1 }, (_, i) => px(along(i / (cells * LINE_STEPS))).join(',')).join(' ')
    return (
      <>
        {Array.from({ length: spec.rows + 1 }, (_, r) => (
          <polyline key={`r${r}`} points={line((t) => meshPoint(spec, t, r / spec.rows), spec.cols)} />
        ))}
        {Array.from({ length: spec.cols + 1 }, (_, c) => (
          <polyline key={`c${c}`} points={line((t) => meshPoint(spec, c / spec.cols, t), spec.rows)} />
        ))}
        {spec.points.map((p, i) => handle(i, p, (to) => onChange({ ...spec, points: spec.points.map((q, j) => (j === i ? to : q)) }), `점 ${i + 1}`))}
      </>
    )
  }
  if (spec.kind === 'perspective') {
    return (
      <>
        <polygon points={spec.points.map((p) => px(p).join(',')).join(' ')} />
        {spec.points.map((p, i) => handle(i, p, (to) => onChange({ ...spec, points: spec.points.map((q, j) => (j === i ? to : q)) }), `모서리 ${i + 1}`))}
      </>
    )
  }
  if (spec.kind === 'lens' || spec.kind === 'swirl') {
    const [cx, cy] = px([spec.cx, spec.cy])
    const radius = spec.radius * side
    return (
      <>
        <circle className="warp-circle" cx={cx} cy={cy} r={radius} />
        {handle('center', [spec.cx, spec.cy], ([x, y]) => onChange({ ...spec, cx: x, cy: y }), '가운데')}
        {handle(
          'radius',
          [spec.cx + radius / area.w, spec.cy],
          ([x, y]) => {
            const r = Math.hypot((x - spec.cx) * area.w, (y - spec.cy) * area.h) / side
            onChange({ ...spec, radius: Math.max(0.05, Math.min(1.5, r)) })
          },
          '반경'
        )}
      </>
    )
  }
  return null
}
