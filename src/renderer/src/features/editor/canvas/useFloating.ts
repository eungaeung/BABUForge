import { useEffect, useRef, useState } from 'react'
import { drawText, makeCanvas, type PaintTool, type TextSpec } from '../paint'
import { layerCtx, turned, type Area, type Pt } from './model'
import type { Layers } from './useLayers'
import type { SelectionTools } from './useSelection'

/** A piece of a layer lifted by the move tool, drawn on top until it is placed. */
interface Floating {
  canvas: HTMLCanvasElement
  /** Top-left corner before rotating; the piece turns around its centre. */
  x: number
  y: number
  scale: number
  /** Degrees, clockwise. */
  angle: number
  flipX: boolean
  flipY: boolean
  /** A whole text layer: it is drawn again at its new place, so the text stays sharp and editable. */
  text?: { layer: number; spec: TextSpec } | undefined
}

export interface FloatBox extends Area {
  angle: number
  scale: number
}

interface Deps {
  tool: PaintTool
  layers: Layers
  selection: SelectionTools
  render: () => void
  mark: () => void
}

/** The move tool: lifts the selection or a whole layer, moves, resizes, turns and mirrors it. */
export function useFloating({ tool, layers, selection, render, mark }: Deps) {
  const piece = useRef<Floating | null>(null)
  const from = useRef<{ x: number; y: number; fx: number; fy: number } | null>(null)
  /** The piece as React sees it. */
  const [box, setBox] = useState<FloatBox | null>(null)

  const show = (): void => {
    const f = piece.current
    setBox(f ? { x: f.x, y: f.y, w: f.canvas.width * f.scale, h: f.canvas.height * f.scale, angle: f.angle, scale: f.scale } : null)
  }
  /** Changes the lifted piece and shows it. */
  const change = (patch: Partial<Floating>): void => {
    if (!piece.current) return
    Object.assign(piece.current, patch)
    show()
    render()
  }
  /** Forgets the piece without placing it. */
  const drop = (): void => {
    piece.current = null
    setBox(null)
  }
  const draw = (ctx: CanvasRenderingContext2D): void => {
    const f = piece.current
    if (!f) return
    const w = f.canvas.width * f.scale
    const h = f.canvas.height * f.scale
    ctx.save()
    ctx.imageSmoothingQuality = 'high'
    ctx.translate(f.x + w / 2, f.y + h / 2)
    ctx.rotate((f.angle * Math.PI) / 180)
    ctx.scale(f.flipX ? -1 : 1, f.flipY ? -1 : 1)
    ctx.drawImage(f.canvas, -w / 2, -h / 2, w, h)
    ctx.restore()
  }

  /** Lifts the selection (or the whole active layer) off the layer so it can be moved and resized. */
  const lift = (): void => {
    if (piece.current) return
    const layer = layers.current()
    const area = selection.area()
    if (!area) return
    layers.snapshot()
    const canvas = makeCanvas(area.w, area.h)
    const pctx = canvas.getContext('2d')!
    pctx.translate(-area.x, -area.y)
    selection.clip(pctx)
    pctx.drawImage(layer.canvas, 0, 0)
    const ctx = layerCtx(layer)
    ctx.save()
    selection.clip(ctx)
    ctx.clearRect(area.x, area.y, area.w, area.h)
    ctx.restore()
    piece.current = {
      canvas,
      x: area.x,
      y: area.y,
      scale: 1,
      angle: 0,
      flipX: false,
      flipY: false,
      text: layer.text && !selection.current.current ? { layer: layer.id, spec: layer.text } : undefined
    }
    // The layer is empty now (or has a hole); placing the piece sets the text again.
    layer.text = undefined
    show()
    render()
  }

  /** Puts a lifted piece down onto the active layer. */
  const place = (): void => {
    const f = piece.current
    if (!f) return
    const layer = layers.current()
    if (f.text?.layer === layer.id && !f.flipX && !f.flipY) {
      // The same move, turn and resize for the text's own corner.
      const t = f.text.spec
      const a = (f.angle * Math.PI) / 180
      const dx = (t.x - f.canvas.width / 2) * f.scale
      const dy = (t.y - f.canvas.height / 2) * f.scale
      layer.text = {
        ...t,
        x: f.x + (f.canvas.width * f.scale) / 2 + dx * Math.cos(a) - dy * Math.sin(a),
        y: f.y + (f.canvas.height * f.scale) / 2 + dx * Math.sin(a) + dy * Math.cos(a),
        size: Math.round(t.size * f.scale * 10) / 10,
        spacing: Math.round(t.spacing * f.scale * 10) / 10,
        rotation: Math.round(((((t.rotation + f.angle + 180) % 360) + 360) % 360) - 180)
      }
      drawText(layerCtx(layer), layer.text)
    } else {
      draw(layerCtx(layer))
      layer.text = undefined
    }
    drop()
    selection.drop()
    layers.sync()
    mark()
  }

  // Changing tools places a lifted piece.
  useEffect(() => {
    if (tool !== 'move') place()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool])

  /** Lifts a piece if there is none, and starts moving it. */
  const startDrag = (p: Pt): void => {
    lift()
    const f = piece.current
    if (f) from.current = { x: p.x, y: p.y, fx: f.x, fy: f.y }
  }
  /** Goes on with the move. False when there is none. */
  const drag = (p: () => Pt): boolean => {
    const s = from.current
    if (!s || !piece.current) return false
    const at = p()
    change({ x: Math.round(s.fx + at.x - s.x), y: Math.round(s.fy + at.y - s.y) })
    return true
  }
  const endDrag = (): void => {
    from.current = null
  }

  const turnBy = (deg: number): void => {
    if (piece.current) change({ angle: turned(piece.current.angle + deg) })
  }
  /** Turns the piece so that its top points at `p`. */
  const turnTo = (p: Pt, snap: boolean): void => {
    const f = piece.current
    if (!f) return
    const cx = f.x + (f.canvas.width * f.scale) / 2
    const cy = f.y + (f.canvas.height * f.scale) / 2
    // The grip is above the centre, so straight up is 0°.
    const a = (Math.atan2(p.y - cy, p.x - cx) * 180) / Math.PI + 90
    change({ angle: turned(snap ? Math.round(a / 15) * 15 : Math.round(a)) })
  }
  /** Resizes the piece around its centre. */
  const resize = (factor: number): void => {
    const f = piece.current
    if (!f) return
    const w = f.canvas.width * f.scale
    const h = f.canvas.height * f.scale
    const scale = Math.max(0.05, Math.min(10, f.scale * factor))
    change({ scale, x: Math.round(f.x + (w - f.canvas.width * scale) / 2), y: Math.round(f.y + (h - f.canvas.height * scale) / 2) })
  }
  /** Mirrors the piece as it is seen, also when it is turned. */
  const flip = (axis: 'flipX' | 'flipY'): void => {
    const f = piece.current
    if (f) change({ [axis]: !f[axis], angle: turned(-f.angle) })
  }

  return { box, lifted: () => piece.current !== null, draw, drop, place, startDrag, drag, endDrag, turnBy, turnTo, resize, flip }
}

export type FloatingTools = ReturnType<typeof useFloating>
