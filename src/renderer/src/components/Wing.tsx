import { help } from '../help/content'
import { useEffect, useRef, useState } from 'react'

interface Props {
  side: 'left' | 'right'
  width: number
  collapsed: boolean
  minWidth?: number
  maxWidth?: number
  onResize: (width: number) => void
  onToggle: () => void
  /** Label on the collapsed strip. */
  label: string
  /**
   * Folds the wing while the window is narrower than this (CSS px) and unfolds it again when the
   * window grows. The user's own fold state is left alone.
   */
  autoCollapseBelow?: number
  className?: string
  children: React.ReactNode
}

/** True while the window is narrower than `px` (never when `px` is undefined). */
function useNarrow(px: number | undefined): boolean {
  const [narrow, setNarrow] = useState(() => px !== undefined && window.innerWidth < px)
  useEffect(() => {
    if (px === undefined) return
    const check = (): void => setNarrow(window.innerWidth < px)
    check()
    window.addEventListener('resize', check)
    return () => window.removeEventListener('resize', check)
  }, [px])
  return narrow
}

/** Side panel with a drag handle on its inner edge and a collapse toggle. */
export function Wing(props: Props): React.JSX.Element {
  const { side, width, minWidth = 260, maxWidth = 760, onResize, label, className, children } = props
  const start = useRef<{ x: number; w: number } | null>(null)
  const narrow = useNarrow(props.autoCollapseBelow)
  // Opened by hand while the window is narrow; forgotten once the window is wide again.
  const [openAnyway, setOpenAnyway] = useState(false)
  useEffect(() => {
    if (!narrow) setOpenAnyway(false)
  }, [narrow])
  const autoFolded = narrow && !props.collapsed
  const collapsed = props.collapsed || (autoFolded && !openAnyway)
  const onToggle = autoFolded ? () => setOpenAnyway((o) => !o) : props.onToggle

  if (collapsed) {
    return (
      <button className={`wing-collapsed ${side}`} onClick={onToggle} title={`${label} 펼치기`} aria-label={`${label} 펼치기`}>
        <span>{side === 'left' ? '›' : '‹'}</span>
        <span className="wing-label">{label}</span>
      </button>
    )
  }

  const handle = (
    <div {...help('wing.handle')}
      className={`wing-handle ${side}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={`${label} 너비 조절`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        start.current = { x: e.clientX, w: width }
      }}
      onPointerMove={(e) => {
        if (!start.current) return
        const dx = e.clientX - start.current.x
        const next = start.current.w + (side === 'left' ? dx : -dx)
        onResize(Math.max(minWidth, Math.min(maxWidth, Math.round(next))))
      }}
      onPointerUp={() => (start.current = null)}
      onDoubleClick={onToggle}
    />
  )

  return (
    <aside className={`wing ${side} ${className ?? ''}`} style={{ width }}>
      <button className={`wing-toggle ${side}`} onClick={onToggle} title={`${label} 접기`} aria-label={`${label} 접기`}>
        {side === 'left' ? '‹' : '›'}
      </button>
      <div className="wing-body">{children}</div>
      {handle}
    </aside>
  )
}
