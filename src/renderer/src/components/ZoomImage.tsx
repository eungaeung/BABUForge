import { useEffect, useRef, useState } from 'react'

/**
 * An image that fits its box and can be zoomed with the wheel (around the cursor) and moved by
 * dragging. Double-click goes back to fitting. A new `src` resets the view.
 */
export function ZoomImage({ src, alt, onContextMenu }: { src: string; alt: string; onContextMenu?: (e: React.MouseEvent) => void }): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0 })
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null)

  useEffect(() => setView({ zoom: 1, x: 0, y: 0 }), [src])

  return (
    <div
      ref={box}
      className="zoom-box"
      onWheel={(e) => {
        const r = box.current!.getBoundingClientRect()
        // Cursor position relative to the box centre, where the image sits when not moved.
        const mx = e.clientX - r.left - r.width / 2
        const my = e.clientY - r.top - r.height / 2
        setView((v) => {
          const zoom = Math.max(1, Math.min(8, v.zoom * (e.deltaY < 0 ? 1.2 : 1 / 1.2)))
          if (zoom === 1) return { zoom: 1, x: 0, y: 0 }
          const k = zoom / v.zoom
          return { zoom, x: mx - (mx - v.x) * k, y: my - (my - v.y) * k }
        })
      }}
      onPointerDown={(e) => {
        if (e.button !== 0 || view.zoom === 1) return
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { x: e.clientX, y: e.clientY, ox: view.x, oy: view.y }
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (d) setView((v) => ({ ...v, x: d.ox + e.clientX - d.x, y: d.oy + e.clientY - d.y }))
      }}
      onPointerUp={() => (drag.current = null)}
      onDoubleClick={() => setView({ zoom: 1, x: 0, y: 0 })}
      style={{ cursor: view.zoom > 1 ? (drag.current ? 'grabbing' : 'grab') : 'zoom-in' }}
    >
      <img
        className="preview-img"
        src={src}
        alt={alt}
        draggable={false}
        onContextMenu={onContextMenu}
        style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}
      />
      {view.zoom > 1 && <span className="zoom-badge">{Math.round(view.zoom * 100)}% · 더블클릭 맞춤</span>}
    </div>
  )
}
