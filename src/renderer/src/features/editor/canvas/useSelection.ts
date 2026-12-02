import { useRef, useState } from 'react'
import { boundsOf, traceMask } from '@shared/selection-trace'
import { toast } from '../../../components/notices'
import { makeCanvas } from '../paint'
import type { Area, Pt } from './model'

/** Area the tools are limited to. */
export interface Selection {
  loops: Pt[][]
  rule: CanvasFillRule
  /** Made by inverting this one. */
  inverseOf?: Selection | undefined
}

/** The selection, and dragging a new one with the rectangle or the lasso. `size` is the picture's. */
export function useSelection(size: () => { w: number; h: number }) {
  const [selection, setSelection] = useState<Selection | null>(null)
  const current = useRef<{ sel: Selection; path: Path2D } | null>(null)
  /** Outline that is being dragged. */
  const [outline, setOutline] = useState<Pt[] | null>(null)
  /** Lasso points while dragging (the state copy is only for drawing the outline). */
  const lassoPts = useRef<Pt[] | null>(null)
  /** Where a rectangle selection started. */
  const rectFrom = useRef<Pt | null>(null)

  const select = (sel: Selection | null): void => {
    if (sel) {
      const path = new Path2D()
      for (const loop of sel.loops) {
        loop.forEach((p, i) => (i ? path.lineTo(p.x, p.y) : path.moveTo(p.x, p.y)))
        path.closePath()
      }
      current.current = { sel, path }
    } else current.current = null
    setSelection(sel)
  }
  const drop = (): void => select(null)
  /** Limits drawing to the selection. */
  const clip = (ctx: CanvasRenderingContext2D): void => {
    const s = current.current
    if (s) ctx.clip(s.path, s.sel.rule)
  }
  /** The box around the selection, or the whole picture. Null when the selection is outside it. */
  const area = (): Area | null => {
    const { w, h } = size()
    return current.current ? boundsOf(current.current.sel.loops, w, h) : { x: 0, y: 0, w, h }
  }
  const invert = (): void => {
    const s = current.current
    if (!s) return
    // Inverting twice gives back the very same outline.
    if (s.sel.inverseOf) return select(s.sel.inverseOf)
    const { w, h } = size()
    const ctx = makeCanvas(w, h).getContext('2d', { willReadFrequently: true })!
    ctx.fill(s.path, s.sel.rule)
    const px = ctx.getImageData(0, 0, w, h).data
    const mask = new Uint8Array(w * h)
    for (let i = 0; i < mask.length; i++) mask[i] = px[i * 4 + 3]! < 128 ? 1 : 0
    const loops = traceMask(mask, w, h)
    if (!loops.length) {
      toast('그림 전체가 선택되어 있어 반전할 곳이 없습니다')
      return
    }
    select({ loops, rule: 'evenodd', inverseOf: s.sel })
  }

  // ---- dragging ----
  /** Corners of the rectangle from where the drag started to `p`, whole pixels inside the picture. */
  const rectTo = (p: Pt, square: boolean): Pt[] => {
    const a = rectFrom.current!
    const { w, h } = size()
    let dx = p.x - a.x
    let dy = p.y - a.y
    if (square) {
      const s = Math.max(Math.abs(dx), Math.abs(dy))
      dx = dx < 0 ? -s : s
      dy = dy < 0 ? -s : s
    }
    const inX = (v: number): number => Math.max(0, Math.min(w, Math.round(v)))
    const inY = (v: number): number => Math.max(0, Math.min(h, Math.round(v)))
    const [x0, x1] = [inX(a.x), inX(a.x + dx)]
    const [y0, y1] = [inY(a.y), inY(a.y + dy)]
    return [
      { x: x0, y: y0 },
      { x: x1, y: y0 },
      { x: x1, y: y1 },
      { x: x0, y: y1 }
    ]
  }
  const startDrag = (tool: 'rect' | 'lasso', p: Pt): void => {
    if (tool === 'rect') rectFrom.current = p
    else {
      lassoPts.current = [p]
      setOutline([p])
    }
  }
  /** Goes on with the drag; `points` are all places since the last call. False when there is none. */
  const drag = (p: Pt, points: () => Pt[], square: boolean): boolean => {
    if (rectFrom.current) {
      setOutline(rectTo(p, square))
      return true
    }
    if (!lassoPts.current) return false
    lassoPts.current.push(...points())
    setOutline([...lassoPts.current])
    return true
  }
  /** Ends the drag at `p`, if there is one. */
  const endDrag = (p: () => Pt, square: boolean): void => {
    if (rectFrom.current) {
      const r = rectTo(p(), square)
      rectFrom.current = null
      setOutline(null)
      // A plain click drops the selection.
      if (r[0]!.x !== r[2]!.x && r[0]!.y !== r[2]!.y) select({ loops: [r], rule: 'nonzero' })
      else drop()
    }
    const pts = lassoPts.current
    if (pts) {
      // The release point closes the outline too.
      pts.push(p())
      lassoPts.current = null
      if (pts.length >= 3) select({ loops: [pts], rule: 'nonzero' })
      else drop()
      setOutline(null)
    }
  }

  return { selection, current, outline, select, drop, clip, area, invert, startDrag, drag, endDrag }
}

export type SelectionTools = ReturnType<typeof useSelection>
