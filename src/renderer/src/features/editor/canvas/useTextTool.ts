import { useRef, useState } from 'react'
import { drawText, hitsText } from '../paint'
import { layerCtx, type Pt, type TextStyle } from './model'
import type { Layers } from './useLayers'

/** Room the text box needs, in screen pixels. */
const TEXT_BOX = { w: 300, h: 130 }

interface Deps {
  layers: Layers
  style: TextStyle
  /** Text was picked for editing (or closed again): its style goes into the options. */
  onStyle: (style: TextStyle) => void
  onUseColor: (hex: string) => void
  view: Pt & { zoom: number }
  render: () => void
  mark: () => void
}

/** The text tool: types new text onto its own layer, or changes the text of a layer. */
export function useTextTool({ layers, style, onStyle, onUseColor, view, render, mark }: Deps) {
  /** Text being typed, at `x`, `y` in the picture and `sx`, `sy` on screen; `layer` is set when it is an existing text layer. */
  const [at, setAt] = useState<{ x: number; y: number; sx: number; sy: number; layer?: number } | null>(null)
  const [text, setText] = useState('')
  /** Text layer being edited: hidden, because the text box shows it. */
  const editing = useRef<number | null>(null)
  /** Text options from before an existing text was opened; new text goes on with them. */
  const styleBefore = useRef<TextStyle | null>(null)

  /**
   * Text goes onto a layer of its own, so it can be hidden, faded, deleted or changed later.
   * Editing draws the layer again; leaving nothing removes it.
   */
  const commit = (): void => {
    const old = at?.layer !== undefined ? layers.byId(at.layer) : undefined
    if (at && text.trim()) {
      const { w, h } = layers.size()
      layers.snapshot()
      const name = `문자: ${text.trim().slice(0, 12)}`
      let l = old
      if (l) {
        layerCtx(l).clearRect(0, 0, w, h)
        // A name given by hand stays.
        if (l.name.startsWith('문자: ')) l.name = name
      } else {
        l = layers.create(name, w, h)
        layers.insert(l)
      }
      layers.setActive(l.id)
      l.text = { ...style, text, x: at.x, y: at.y }
      drawText(layerCtx(l), l.text)
      onUseColor(style.color)
      layers.sync()
      mark()
    } else if (old) layers.remove(old.id)
    cancel()
  }
  /** Closes the text box; the text options go back to what they were. */
  const cancel = (): void => {
    if (styleBefore.current) onStyle(styleBefore.current)
    styleBefore.current = null
    editing.current = null
    setAt(null)
    setText('')
    render()
  }

  /** A click at `p` in the picture, which is `screen` in a view of `viewSize` pixels. */
  const click = (p: Pt, screen: Pt, viewSize: { width: number; height: number }): void => {
    const ctx = layerCtx(layers.current())
    const before = styleBefore.current ?? style
    // Text that was being typed is kept.
    if (at && text.trim()) commit()
    else cancel()
    // Keeps the whole text box in view.
    const inView = (v: number, max: number): number => Math.max(0, Math.min(Math.max(0, max), v))
    const boxAt = (sx: number, sy: number): { sx: number; sy: number } => ({ sx: inView(sx, viewSize.width - TEXT_BOX.w), sy: inView(sy, viewSize.height - TEXT_BOX.h) })
    const hit = [...layers.all.current].reverse().find((l) => l.visible && l.text && hitsText(ctx, l.text, p.x, p.y))
    if (hit?.text) {
      const { text: body, x, y, ...hitStyle } = hit.text
      styleBefore.current = before
      editing.current = hit.id
      layers.setActive(hit.id)
      onStyle(hitStyle)
      setText(body)
      setAt({ x, y, ...boxAt(view.x + x * view.zoom, view.y + y * view.zoom), layer: hit.id })
    } else {
      setAt({ x: p.x, y: p.y, ...boxAt(screen.x, screen.y) })
      setText('')
    }
    render()
  }

  return { at, text, setText, editing, commit, cancel, click }
}
