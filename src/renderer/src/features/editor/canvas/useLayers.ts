import { useRef, useState } from 'react'
import { makeCanvas } from '../paint'
import { layerCtx, type Layer, type LayerInfo } from './model'

interface Snapshot {
  layers: (LayerInfo & { data: ImageData })[]
  active: number
}

/** Keeps undo snapshots under ~400 MB, however large the image. */
const UNDO_BUDGET = 400 * 1024 * 1024

interface Deps {
  /** The state on screen is about to be replaced by an earlier or later one. */
  onLeave: () => void
  /** Draws the picture again. */
  render: () => void
  /** The picture has changed. */
  mark: () => void
}

/**
 * The layer stack (bottom first) with its undo history. The pixels live in refs: drawing must not
 * wait for React. `sync` shows the list of layers again after a change.
 */
export function useLayers({ onLeave, render, mark }: Deps) {
  const all = useRef<Layer[]>([])
  const nextId = useRef(1)
  const [list, setList] = useState<LayerInfo[]>([])
  const [active, setActiveState] = useState(0)
  const activeId = useRef(0)
  const undoStack = useRef<Snapshot[]>([])
  const redoStack = useRef<Snapshot[]>([])

  const setActive = (id: number): void => {
    activeId.current = id
    setActiveState(id)
  }
  const sync = (): void => setList(all.current.map(({ canvas: _c, ...l }) => ({ ...l })))
  const byId = (id: number): Layer | undefined => all.current.find((l) => l.id === id)
  /** The layer the tools work on. */
  const current = (): Layer => byId(activeId.current) ?? all.current[0]!
  /** Width and height of the picture. */
  const size = (): { w: number; h: number } => {
    const { width: w, height: h } = all.current[0]!.canvas
    return { w, h }
  }
  /** A new empty layer that is not in the stack yet. */
  const create = (name: string, w: number, h: number): Layer => ({ id: nextId.current++, name, canvas: makeCanvas(w, h), visible: true, opacity: 1, blend: 'source-over' })
  /** Puts a layer above the active one. */
  const insert = (l: Layer): void => {
    const at = all.current.findIndex((x) => x.id === activeId.current)
    all.current.splice(at + 1, 0, l)
  }

  // ---- undo ----
  const capture = (): Snapshot => ({
    layers: all.current.map(({ canvas: c, ...l }) => ({ ...l, data: c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height) })),
    active: activeId.current
  })
  const restore = (s: Snapshot): void => {
    onLeave()
    all.current = s.layers.map(({ data, ...l }) => {
      const layer: Layer = { ...l, canvas: makeCanvas(data.width, data.height) }
      layerCtx(layer).putImageData(data, 0, 0)
      return layer
    })
    setActive(s.active)
    sync()
    render()
  }
  /** Remembers the state before a change. */
  const snapshot = (): void => {
    undoStack.current.push(capture())
    redoStack.current = []
    const bytes = (s: Snapshot): number => s.layers.reduce((n, l) => n + l.data.data.length, 0)
    while (undoStack.current.length > 1 && undoStack.current.reduce((n, s) => n + bytes(s), 0) > UNDO_BUDGET) undoStack.current.shift()
  }
  const step = (from: React.RefObject<Snapshot[]>, to: React.RefObject<Snapshot[]>): void => {
    const s = from.current.pop()
    if (!s) return
    to.current.push(capture())
    restore(s)
    mark()
  }
  const undo = (): void => step(undoStack, redoStack)
  const redo = (): void => step(redoStack, undoStack)
  /** Starts over with one layer and no history. */
  const start = (base: Layer): void => {
    all.current = [base]
    setActive(base.id)
    undoStack.current = []
    redoStack.current = []
  }

  // ---- layer actions ----
  const action = (fn: () => void): void => {
    snapshot()
    fn()
    sync()
    mark()
  }
  const add = (): void =>
    action(() => {
      const { w, h } = size()
      const l = create(`레이어 ${nextId.current}`, w, h)
      insert(l)
      setActive(l.id)
    })
  const remove = (id: number): void => {
    if (all.current.length <= 1) return
    action(() => {
      const i = all.current.findIndex((x) => x.id === id)
      all.current.splice(i, 1)
      setActive(all.current[Math.max(0, i - 1)]!.id)
    })
  }
  const move = (id: number, d: 1 | -1): void => {
    const i = all.current.findIndex((x) => x.id === id)
    const j = i + d
    if (i < 0 || j < 0 || j >= all.current.length) return
    action(() => {
      const [l] = all.current.splice(i, 1)
      all.current.splice(j, 0, l!)
    })
  }
  const mergeDown = (id: number): void => {
    const i = all.current.findIndex((x) => x.id === id)
    if (i <= 0) return
    action(() => {
      const top = all.current[i]!
      const below = all.current[i - 1]!
      const ctx = layerCtx(below)
      ctx.globalAlpha = top.visible ? top.opacity : 0
      ctx.globalCompositeOperation = top.blend
      ctx.drawImage(top.canvas, 0, 0)
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = 'source-over'
      below.text = undefined
      all.current.splice(i, 1)
      setActive(below.id)
    })
  }
  const change = (id: number, patch: Partial<Pick<Layer, 'visible' | 'opacity' | 'blend'>>): void => {
    const l = byId(id)
    if (!l) return
    Object.assign(l, patch)
    sync()
    mark()
  }
  const rename = (id: number, name: string): void => {
    const l = byId(id)
    if (l) l.name = name
    sync()
  }

  return { all, list, active, activeId, setActive, sync, byId, current, size, create, insert, snapshot, undo, redo, start, add, remove, move, mergeDown, change, rename }
}

export type Layers = ReturnType<typeof useLayers>
