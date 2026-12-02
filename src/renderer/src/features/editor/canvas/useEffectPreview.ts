import { useEffect, useRef } from 'react'
import { applyFilter } from '@shared/image-filters'
import { applyWarp } from '@shared/image-warp'
import type { Fx } from '../fx'
import { makeCanvas } from '../paint'
import { layerCtx, type Area } from './model'
import type { Layers } from './useLayers'
import type { SelectionTools } from './useSelection'

/** Preview size of filters and warps, in pixels. */
const PREVIEW_PIXELS = 1_000_000

interface Deps {
  fx: Fx | null
  layers: Layers
  selection: SelectionTools
  /** Size of the picture; 0 until it has loaded. */
  size: { w: number; h: number }
  /** Goes up when layers change, so the preview is made again. */
  revision: number
  /** Puts down a lifted piece. */
  place: () => void
  render: () => void
  mark: () => void
}

/** Filters and warps: the preview on the active layer, and applying it at full size. */
export function useEffectPreview({ fx, layers, selection, size, revision, place, render, mark }: Deps) {
  /** The active layer with the filter or warp on it, as shown while it is set up. */
  const shown = useRef<{ id: number; canvas: HTMLCanvasElement } | null>(null)

  /** The selected part of the active layer with the effect on it, made from at most `pixels` pixels. */
  const make = (effect: Fx, pixels: number): { piece: HTMLCanvasElement; area: Area } | null => {
    const area = selection.area()
    if (!area) return null
    const k = Math.min(1, Math.sqrt(pixels / (area.w * area.h)))
    const piece = makeCanvas(Math.max(1, Math.round(area.w * k)), Math.max(1, Math.round(area.h * k)))
    const ctx = piece.getContext('2d', { willReadFrequently: true })!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(layers.current().canvas, area.x, area.y, area.w, area.h, 0, 0, piece.width, piece.height)
    const img = ctx.getImageData(0, 0, piece.width, piece.height)
    const data = effect.kind === 'filter' ? applyFilter(img, effect.id, effect.params, piece.width / area.w) : applyWarp(img, effect.spec)
    ctx.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, piece.width, piece.height), 0, 0)
    return { piece, area }
  }
  /** Replaces the selected part of a layer (transparent pixels included). */
  const put = (ctx: CanvasRenderingContext2D, made: NonNullable<ReturnType<typeof make>>): void => {
    ctx.save()
    selection.clip(ctx)
    ctx.imageSmoothingQuality = 'high'
    ctx.globalCompositeOperation = 'copy'
    ctx.drawImage(made.piece, made.area.x, made.area.y, made.area.w, made.area.h)
    ctx.restore()
  }

  // The preview follows its settings, the layer, the selection and edits (undo).
  useEffect(() => {
    if (!size.w) return
    if (!fx) {
      if (shown.current) {
        shown.current = null
        render()
      }
      return
    }
    place()
    const frame = requestAnimationFrame(() => {
      const layer = layers.current()
      const made = make(fx, PREVIEW_PIXELS)
      if (made) {
        const canvas = makeCanvas(layer.canvas.width, layer.canvas.height)
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(layer.canvas, 0, 0)
        put(ctx, made)
        shown.current = { id: layer.id, canvas }
      } else shown.current = null
      render()
    })
    return () => cancelAnimationFrame(frame)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fx, layers.active, selection.selection, revision, size])

  /** Applies the filter or warp being previewed, at full size. */
  const apply = (): void => {
    if (!fx) return
    const layer = layers.current()
    if (!layer.visible) throw new Error('숨긴 레이어에는 적용할 수 없습니다. 레이어를 보이게 하세요.')
    place()
    const made = make(fx, Infinity)
    if (!made) return
    layers.snapshot()
    put(layerCtx(layer), made)
    layer.text = undefined
    shown.current = null
    layers.sync()
    mark()
  }

  return { shown, apply }
}
