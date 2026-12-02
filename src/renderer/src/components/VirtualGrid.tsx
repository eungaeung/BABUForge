import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { layoutRows, rowsBetween } from '@shared/virtual-rows'

/** How far above and below the view rows are already drawn. */
const AHEAD_PX = 800

interface Props {
  /** The element that scrolls; the grid is somewhere inside it. */
  scroller: React.RefObject<HTMLElement | null>
  /** Width / height of each picture. */
  ratios: number[]
  columns: number
  gap: number
  /** Draws one cell. It must set its own key. */
  children: (index: number) => React.ReactNode
}

/**
 * A picture grid that only draws the rows near the view, so folders with thousands of pictures
 * open and scroll quickly. Rows are as tall as their tallest picture, like in a normal grid.
 */
export function VirtualGrid({ scroller, ratios, columns, gap, children }: Props): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [[first, end], setRows] = useState<[number, number]>([0, 0])
  const layout = useMemo(() => layoutRows(ratios, columns, width, gap), [ratios, columns, width, gap])

  // Measured before painting, so the first rows are there at once.
  useLayoutEffect(() => {
    const view = scroller.current
    const el = box.current
    if (!view || !el) return
    const update = (): void => {
      // A hidden page has no size; the last rows stay until it shows again.
      if (!el.clientWidth) return
      setWidth(el.clientWidth)
      const top = view.getBoundingClientRect().top - el.getBoundingClientRect().top
      const next = rowsBetween(layout, top - AHEAD_PX, top + view.clientHeight + AHEAD_PX)
      setRows((cur) => (cur[0] === next[0] && cur[1] === next[1] ? cur : next))
    }
    update()
    view.addEventListener('scroll', update, { passive: true })
    const resized = new ResizeObserver(update)
    resized.observe(view)
    resized.observe(el)
    return () => {
      view.removeEventListener('scroll', update)
      resized.disconnect()
    }
  }, [scroller, layout])

  // Fewer columns or pictures can leave the scroll position beyond the end.
  useEffect(() => {
    const view = scroller.current
    if (view && view.scrollTop > view.scrollHeight - view.clientHeight) view.scrollTop = view.scrollHeight
  }, [scroller, layout.total])

  const cols = Math.max(1, columns)
  const rows: React.ReactNode[] = []
  for (let r = first; r < Math.min(end, layout.tops.length); r++) {
    rows.push(
      <div key={r} className="virtual-row" style={{ top: layout.tops[r], gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, columnGap: gap }}>
        {Array.from({ length: Math.min(cols, ratios.length - r * cols) }, (_, k) => children(r * cols + k))}
      </div>
    )
  }
  return (
    <div ref={box} className="virtual-grid" style={{ height: layout.total }}>
      {rows}
    </div>
  )
}
