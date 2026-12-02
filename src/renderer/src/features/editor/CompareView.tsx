import { useEffect, useRef, useState } from 'react'
import { isShortcut, keysTaken } from '../../shortcuts'

/**
 * Before / after of an edited image. "slider": the after image with the before image revealed
 * left of a draggable line. "arrows": one image at a time, ← shows before, → shows after.
 */
export function CompareView({ before, after, mode, active }: { before: string; after: string; mode: 'slider' | 'arrows'; active: boolean }): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const [split, setSplit] = useState(0.5)
  const [showBefore, setShowBefore] = useState(false)
  const dragging = useRef(false)

  useEffect(() => {
    setShowBefore(false)
  }, [after])

  useEffect(() => {
    if (!active || mode !== 'arrows') return
    const key = (e: KeyboardEvent): void => {
      if (keysTaken(e)) return
      if (isShortcut(e, 'compare.before')) setShowBefore(true)
      if (isShortcut(e, 'compare.after')) setShowBefore(false)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [active, mode])

  if (mode === 'arrows') {
    return (
      <div className="compare-box">
        <img className="editor-preview" src={showBefore ? before : after} alt="" />
        <span className="compare-label">{showBefore ? '전 (←)' : '후 (→)'}</span>
      </div>
    )
  }

  const move = (clientX: number): void => {
    const r = box.current!.getBoundingClientRect()
    setSplit(Math.max(0, Math.min(1, (clientX - r.left) / r.width)))
  }
  return (
    <div
      className="compare-box"
      ref={box}
      onPointerDown={(e) => {
        dragging.current = true
        e.currentTarget.setPointerCapture(e.pointerId)
        move(e.clientX)
      }}
      onPointerMove={(e) => dragging.current && move(e.clientX)}
      onPointerUp={() => (dragging.current = false)}
    >
      <img className="editor-preview" src={after} alt="" draggable={false} />
      {/* The before image is clipped to the left part. Both use the same fit, so they line up. */}
      <img className="editor-preview compare-before" src={before} alt="" draggable={false} style={{ clipPath: `inset(0 ${(1 - split) * 100}% 0 0)` }} />
      <div className="compare-line" style={{ left: `${split * 100}%` }} />
      <span className="compare-label left">전</span>
      <span className="compare-label">후</span>
    </div>
  )
}
