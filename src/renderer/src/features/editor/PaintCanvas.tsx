import { useEffect, useImperativeHandle, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocal } from '../../hooks/useLocal'
import { isShortcut, keysTaken, useShortcutText } from '../../shortcuts'
import { layerCtx, type Pt, type TextStyle } from './canvas/model'
import { FloatBar, FloatFrame, SelectionBar, SelectionOutline, TextEntry, type SvgProps } from './canvas/overlays'
import { useEffectPreview } from './canvas/useEffectPreview'
import { useFloating } from './canvas/useFloating'
import { useLayers } from './canvas/useLayers'
import { useSelection } from './canvas/useSelection'
import { useTextTool } from './canvas/useTextTool'
import { packWork, unpackWork } from './canvas/work-file'
import type { Fx } from './fx'
import { LayerPanel } from './LayerPanel'
import { adjustFilter, applyAdjust, blurOf, floodMask, makeCanvas, maskCanvas, mosaicOf, strokeSegment, type Adjust, type BrushSettings, type PaintTool } from './paint'
import { WarpOverlay } from './WarpOverlay'

export interface PaintHandle {
  undo(): void
  redo(): void
  /** Throws away every change (layers included). */
  reset(): void
  bakeAdjust(a: Adjust): void
  /** Applies the filter or warp being previewed, at full size. */
  applyFx(): void
  toBlob(): Promise<Blob>
  dirty(): boolean
  /** Layers as a work file (ZIP: manifest + one PNG per layer) to continue later. */
  exportWork(): Promise<Blob>
  /** Replaces the layers with a work file's. */
  importWork(data: Blob): Promise<void>
}

interface Props {
  src: string
  tool: PaintTool
  brush: BrushSettings
  /** Live preview of a color adjustment (not yet baked). */
  adjust: Adjust | null
  textStyle: TextStyle
  /** Filter or warp being set up; previewed on the active layer. */
  fx: Fx | null
  onFx: (fx: Fx | null) => void
  onPickColor: (hex: string) => void
  /** A color was painted with (for the recent colors). */
  onUseColor: (hex: string) => void
  /** Text was picked for editing: its style goes into the options. */
  onTextStyle: (style: TextStyle) => void
  /** Where the layer panel goes. Without it the panel floats over the canvas. */
  layerHost: HTMLElement | null
  onChange: () => void
  handle: React.Ref<PaintHandle>
}

/**
 * Canvas painting surface with layers. Wheel zooms around the cursor; middle button, or
 * Space + drag, pans; double-clicking outside the image fits it again. A selection limits
 * painting, filters and warps to the area inside it.
 *
 * This component shows the picture, handles the view and the brushes, and passes pointer and keys
 * on. The rest is in `canvas/`: layers and undo, the selection, the move tool, the preview of
 * filters and warps, the text tool, work files, and what lies over the picture.
 */
export function PaintCanvas({ src, tool, brush, adjust, textStyle, fx, onFx, onPickColor, onUseColor, onTextStyle, layerHost, onChange, handle }: Props): React.JSX.Element {
  const keys = useShortcutText()
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const original = useRef<HTMLCanvasElement | null>(null)
  const reveal = useRef<HTMLCanvasElement | undefined>(undefined)
  const last = useRef<{ x: number; y: number; size: number } | null>(null)
  const panning = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null)
  const spaceDown = useRef(false)
  const changed = useRef(false)
  const fitted = useRef(true)
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0 })
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [cursor, setCursor] = useState<Pt | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [dockOpen, setDockOpen] = useLocal('babu.editor.layersOpen', true)
  const [floatOpen, setFloatOpen] = useState(false)
  /** Goes up when layers change, so the effect preview is made again. */
  const [revision, setRevision] = useState(0)

  // ---- showing the picture ----
  /**
   * Draws the visible layers. `live` is the view on screen: with the effect preview and the lifted
   * piece, and without the text being edited.
   */
  const drawLayers = (ctx: CanvasRenderingContext2D, live: boolean): void => {
    for (const l of layers.all.current) {
      if (!l.visible || (live && l.id === text.editing.current)) continue
      ctx.globalAlpha = l.opacity
      ctx.globalCompositeOperation = l.blend
      const preview = effect.shown.current
      ctx.drawImage(live && preview?.id === l.id ? preview.canvas : l.canvas, 0, 0)
      if (live && l.id === layers.activeId.current) float.draw(ctx)
    }
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
  }
  /** Draws the visible layers onto the display canvas. */
  const render = (): void => {
    const c = canvas.current
    if (!c) return
    const ctx = c.getContext('2d')!
    ctx.clearRect(0, 0, c.width, c.height)
    drawLayers(ctx, true)
  }
  /** The visible picture as one canvas (for the picker, fill, effect pens and saving). */
  const composite = (): HTMLCanvasElement => {
    const { w, h } = layers.size()
    const c = makeCanvas(w, h)
    drawLayers(c.getContext('2d', { willReadFrequently: true })!, false)
    return c
  }
  /** The picture has changed. */
  const mark = (): void => {
    changed.current = true
    setRevision((n) => n + 1)
    render()
    onChange()
  }

  // A lifted piece belongs to the state that undo and redo leave.
  const layers = useLayers({ onLeave: () => float.drop(), render, mark })
  const selection = useSelection(layers.size)
  const float = useFloating({ tool, layers, selection, render, mark })
  const effect = useEffectPreview({ fx, layers, selection, size, revision, place: float.place, render, mark })
  const text = useTextTool({ layers, style: textStyle, onStyle: onTextStyle, onUseColor, view, render, mark })

  const fit = (): void => {
    const c = canvas.current
    const b = box.current?.getBoundingClientRect()
    if (!c || !b || !c.width || !b.width) return
    const zoom = Math.min(8, (b.width - 24) / c.width, (b.height - 24) / c.height)
    setView({ zoom, x: (b.width - c.width * zoom) / 2, y: (b.height - c.height * zoom) / 2 })
    fitted.current = true
  }

  // Keep the image fitted when the view changes size (wings folded, window resized).
  useEffect(() => {
    const ro = new ResizeObserver(() => fitted.current && fit())
    if (box.current) ro.observe(box.current)
    return () => ro.disconnect()
  }, [])

  // Load the image into the bottom layer and keep a copy of the original.
  useEffect(() => {
    const img = new Image()
    img.onload = () => {
      const w = img.naturalWidth
      const h = img.naturalHeight
      const c = canvas.current!
      c.width = w
      c.height = h
      const base = layers.create('원본', w, h)
      layerCtx(base).drawImage(img, 0, 0)
      const o = makeCanvas(w, h)
      o.getContext('2d')!.drawImage(img, 0, 0)
      original.current = o
      layers.start(base)
      changed.current = false
      selection.drop()
      setSize({ w, h })
      layers.sync()
      render()
      fit()
      setLoadError(null)
    }
    img.onerror = () => setLoadError('이미지를 불러오지 못했습니다')
    // The image comes from the local server (another origin). Without CORS the canvas would be
    // "tainted": reading pixels (undo, effect pens, picker) and saving would all throw.
    img.crossOrigin = 'anonymous'
    img.src = src
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src])

  useImperativeHandle(handle, () => ({
    undo: layers.undo,
    redo: layers.redo,
    reset: () => {
      if (!original.current) return
      float.place()
      layers.snapshot()
      const base = layers.create('원본', original.current.width, original.current.height)
      layerCtx(base).drawImage(original.current, 0, 0)
      layers.all.current = [base]
      layers.setActive(base.id)
      layers.sync()
      mark()
      changed.current = false
      onChange()
    },
    bakeAdjust: (a) => {
      layers.snapshot()
      for (const l of layers.all.current) {
        applyAdjust(l.canvas, a)
        l.text = undefined
      }
      layers.sync()
      mark()
    },
    applyFx: effect.apply,
    toBlob: () => {
      float.place()
      return new Promise<Blob>((resolve, reject) => composite().toBlob((b) => (b ? resolve(b) : reject(new Error('이미지를 만들지 못했습니다'))), 'image/png'))
    },
    dirty: () => changed.current,
    exportWork: async () => {
      float.place()
      return packWork(layers.all.current, layers.activeId.current, size)
    },
    importWork: async (data) => {
      const work = await unpackWork(data, layers.create)
      float.place()
      layers.snapshot()
      const c = canvas.current!
      c.width = work.width
      c.height = work.height
      setSize({ w: work.width, h: work.height })
      layers.all.current = work.layers
      layers.setActive(work.active.id)
      selection.drop()
      layers.sync()
      mark()
      fit()
    }
  }))

  // ---- keyboard ----
  // The key handler is set up once; this keeps it on the current state.
  const now = useRef({ fx, onFx, invert: selection.invert })
  now.current = { fx, onFx, invert: selection.invert }

  // Undo / redo, Space for panning, Esc, and the keys for dropping or inverting the selection.
  useEffect(() => {
    const down = (e: KeyboardEvent): void => {
      // The canvas stays mounted behind other tabs: there the keys are not for it.
      if (!box.current?.getClientRects().length || keysTaken(e)) return
      if (e.code === 'Space') {
        spaceDown.current = true
        e.preventDefault()
      }
      const h = (handle as React.RefObject<PaintHandle | null>).current
      if (isShortcut(e, 'undo')) {
        e.preventDefault()
        h?.undo()
      }
      if (isShortcut(e, 'redo')) {
        e.preventDefault()
        h?.redo()
      }
      if (e.key === 'Enter' && float.lifted()) {
        e.preventDefault()
        float.place()
      }
      if (e.key === 'Escape' && float.lifted()) {
        // Put the piece back where it was.
        e.preventDefault()
        h?.undo()
        return
      }
      if (e.key === 'Escape' && now.current.fx) {
        e.preventDefault()
        now.current.onFx(null)
        return
      }
      if (isShortcut(e, 'selection.invert')) {
        // Also without a selection: the window would use Ctrl+Shift+I itself.
        e.preventDefault()
        if (selection.current.current) now.current.invert()
        return
      }
      if (e.key === 'Escape' || isShortcut(e, 'selection.drop')) {
        e.preventDefault()
        selection.drop()
      }
    }
    const up = (e: KeyboardEvent): void => {
      if (e.code === 'Space') spaceDown.current = false
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
    // Everything else it uses works on refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handle])

  // ---- drawing ----
  const toImage = (e: { clientX: number; clientY: number }): Pt => {
    const r = canvas.current!.getBoundingClientRect()
    return { x: ((e.clientX - r.left) / r.width) * canvas.current!.width, y: ((e.clientY - r.top) / r.height) * canvas.current!.height }
  }
  const sizeFor = (e: { pointerType: string; pressure: number }): number =>
    brush.pressure && e.pointerType === 'pen' ? Math.max(1, brush.size * (0.2 + 0.8 * (e.pressure || 0.5))) : brush.size

  /** Runs a drawing step on the active layer, limited to the selection. */
  const onActive = (fn: (ctx: CanvasRenderingContext2D) => void): void => {
    const layer = layers.current()
    const ctx = layerCtx(layer)
    ctx.save()
    selection.clip(ctx)
    fn(ctx)
    ctx.restore()
    if (layer.text) {
      layer.text = undefined
      layers.sync()
    }
  }

  const fillAt = (p: Pt): void => {
    const all = composite()
    const img = all.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, all.width, all.height)
    const mask = floodMask(img, p.x, p.y, brush.tolerance ?? 32)
    layers.snapshot()
    onUseColor(brush.color)
    const paintC = maskCanvas(mask, all.width, all.height, brush.color, brush.opacity)
    onActive((ctx) => ctx.drawImage(paintC, 0, 0))
    mark()
  }

  /** Fills the selection with the brush color, or clears it. */
  const selectionOp = (kind: 'fill' | 'clear'): void => {
    const sel = selection.current.current
    if (!sel) return
    layers.snapshot()
    if (kind === 'fill') onUseColor(brush.color)
    const bottom = layers.current() === layers.all.current[0]
    onActive((ctx) => {
      if (kind === 'fill') {
        ctx.globalAlpha = brush.opacity
        ctx.fillStyle = brush.color
        ctx.fill(sel.path, sel.sel.rule)
      } else if (bottom && original.current) {
        // The bottom layer goes back to the original inside the selection.
        ctx.clearRect(0, 0, size.w, size.h)
        ctx.drawImage(original.current, 0, 0)
      } else {
        ctx.clearRect(0, 0, size.w, size.h)
      }
    })
    mark()
  }

  // ---- pointer ----
  const onDown = (e: React.PointerEvent): void => {
    if (e.button === 1 || spaceDown.current) {
      panning.current = { x: e.clientX, y: e.clientY, ox: view.x, oy: view.y }
      e.currentTarget.setPointerCapture(e.pointerId)
      return
    }
    // While a filter or warp is set up, only its handles react.
    if (e.button !== 0 || !original.current || fx) return
    const p = toImage(e)
    const layer = layers.current()
    if (tool === 'picker') {
      const d = composite().getContext('2d')!.getImageData(Math.floor(p.x), Math.floor(p.y), 1, 1).data
      onPickColor(`#${[d[0], d[1], d[2]].map((v) => (v ?? 0).toString(16).padStart(2, '0')).join('')}`)
      return
    }
    if (tool === 'text') {
      const b = box.current!.getBoundingClientRect()
      text.click(p, { x: e.clientX - b.left, y: e.clientY - b.top }, b)
      return
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    if (tool === 'move') {
      if (layer.visible) float.startDrag(p)
      return
    }
    if (tool === 'rect' || tool === 'lasso') return selection.startDrag(tool, p)
    if (!layer.visible) return
    if (tool === 'fill') return fillAt(p)
    layers.snapshot()
    if (tool === 'pen' || tool === 'pencil' || tool === 'airbrush') onUseColor(brush.color)
    const bottom = layer === layers.all.current[0]
    reveal.current =
      tool === 'eraser'
        ? bottom
          ? original.current
          : undefined
        : tool === 'mosaic'
          ? mosaicOf(composite(), brush.block)
          : tool === 'blur'
            ? blurOf(composite(), brush.blur)
            : undefined
    const pt = { ...p, size: sizeFor(e) }
    onActive((ctx) => strokeSegment(ctx, tool, pt, pt, brush, reveal.current))
    last.current = pt
    mark()
  }

  const onMove = (e: React.PointerEvent): void => {
    const b = box.current!.getBoundingClientRect()
    setCursor({ x: e.clientX - b.left, y: e.clientY - b.top })
    if (panning.current) {
      const p = panning.current
      fitted.current = false
      setView((v) => ({ ...v, x: p.ox + e.clientX - p.x, y: p.oy + e.clientY - p.y }))
      return
    }
    if (float.drag(() => toImage(e))) return
    // Coalesced events keep fast strokes (and lasso outlines) complete.
    const coalesced = 'getCoalescedEvents' in e.nativeEvent ? e.nativeEvent.getCoalescedEvents() : []
    const events = coalesced.length ? coalesced : [e.nativeEvent]
    if (selection.drag(toImage(e), () => events.map(toImage), e.shiftKey)) return
    if (!last.current) return
    onActive((ctx) => {
      for (const ev of events) {
        const p = { ...toImage(ev), size: sizeFor(ev) }
        strokeSegment(ctx, tool, last.current!, p, brush, reveal.current)
        last.current = p
      }
    })
    render()
  }

  const onUp = (e: React.PointerEvent): void => {
    selection.endDrag(() => toImage(e), e.shiftKey)
    float.endDrag()
    last.current = null
    panning.current = null
    reveal.current = undefined
  }

  const onWheel = (e: React.WheelEvent): void => {
    // Alt + wheel turns a lifted piece, Ctrl + wheel resizes it.
    if (tool === 'move' && float.lifted() && (e.altKey || e.ctrlKey)) {
      if (e.altKey) float.turnBy(e.deltaY > 0 ? 1 : -1)
      else float.resize(e.deltaY < 0 ? 1.05 : 1 / 1.05)
      return
    }
    const b = box.current!.getBoundingClientRect()
    const mx = e.clientX - b.left
    const my = e.clientY - b.top
    fitted.current = false
    setView((v) => {
      const zoom = Math.max(0.05, Math.min(16, v.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15)))
      const k = zoom / v.zoom
      return { zoom, x: mx - (mx - v.x) * k, y: my - (my - v.y) * k }
    })
  }

  // ---- page ----
  const showBrush = !fx && ['pen', 'pencil', 'airbrush', 'eraser', 'mosaic', 'blur'].includes(tool)
  const selecting = tool === 'lasso' || tool === 'rect'
  const transform = `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`
  const svg: SvgProps = { style: { transform, width: size.w, height: size.h }, viewBox: `0 0 ${size.w} ${size.h}`, 'aria-hidden': true }
  const warpArea = fx?.kind === 'warp' && size.w > 0 ? selection.area() : null

  const layerPanel = (
    <LayerPanel
      layers={layers.list.map((l) => ({ ...l, isText: !!l.text }))}
      active={layers.active}
      docked={!!layerHost}
      open={layerHost ? dockOpen : floatOpen}
      onOpen={layerHost ? setDockOpen : setFloatOpen}
      onSelect={layers.setActive}
      onAdd={layers.add}
      onRename={layers.rename}
      onChange={layers.change}
      onMove={layers.move}
      onMerge={layers.mergeDown}
      onRemove={layers.remove}
    />
  )

  return (
    <div className="paint-box" ref={box} onWheel={onWheel} onPointerLeave={() => setCursor(null)} onDoubleClick={(e) => e.target === e.currentTarget && fit()}>
      {loadError && <p className="error-text">{loadError}</p>}
      <canvas
        ref={canvas}
        className="paint-canvas"
        style={{
          transform,
          filter: adjust ? adjustFilter(adjust) : undefined,
          cursor: fx ? 'default' : tool === 'picker' || selecting || tool === 'fill' ? 'crosshair' : tool === 'text' ? 'text' : tool === 'move' ? 'move' : showBrush ? 'none' : 'default'
        }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onContextMenu={(e) => e.preventDefault()}
      />
      {float.box && size.w > 0 && <FloatFrame svg={svg} box={float.box} zoom={view.zoom} toImage={toImage} onTurn={float.turnTo} />}
      {warpArea && fx?.kind === 'warp' && (
        <svg className="paint-warp" {...svg}>
          <WarpOverlay spec={fx.spec} area={warpArea} zoom={view.zoom} toImage={toImage} onChange={(spec) => onFx({ kind: 'warp', spec })} />
        </svg>
      )}
      {float.box && <FloatBar box={float.box} float={float} />}
      {!float.box && size.w > 0 && <SelectionOutline svg={svg} tools={selection} tool={tool} />}
      {showBrush && cursor && !panning.current && (
        <div className="brush-cursor" style={{ left: cursor.x, top: cursor.y, width: brush.size * view.zoom, height: brush.size * view.zoom }} />
      )}
      {text.at && <TextEntry at={text.at} text={text.text} onText={text.setText} style={textStyle} zoom={view.zoom} onCommit={text.commit} onCancel={text.cancel} />}
      {selection.selection && !float.box && !fx && (
        <SelectionBar onFill={() => selectionOp('fill')} onClear={() => selectionOp('clear')} onInvert={selection.invert} onDrop={selection.drop} />
      )}

      {layerHost ? createPortal(layerPanel, layerHost) : layerPanel}

      <div className="paint-zoom muted">{Math.round(view.zoom * 100)}% · 휠 확대 · 가운데 버튼/Space+드래그 이동 · 바깥 더블클릭 화면 맞춤 · {keys.title('되돌리기', 'undo')}</div>
    </div>
  )
}
