import type { BlendMode, TextSpec } from '../paint'

export interface Pt {
  x: number
  y: number
}

export interface Area extends Pt {
  w: number
  h: number
}

/** Text options, without the text itself and its place. */
export type TextStyle = Omit<TextSpec, 'text' | 'x' | 'y'>

export interface Layer {
  id: number
  name: string
  canvas: HTMLCanvasElement
  visible: boolean
  opacity: number
  blend: BlendMode
  /** Set while the layer is nothing but this text. Painting on the layer turns it into a picture. */
  text?: TextSpec | undefined
}

/** Layer list as React sees it (the canvases stay in a ref). */
export type LayerInfo = Omit<Layer, 'canvas'>

/** Drawing context of a layer. */
export const layerCtx = (l: Layer): CanvasRenderingContext2D => l.canvas.getContext('2d', { willReadFrequently: true })!

/** An angle as −180 < a ≤ 180. */
export const turned = (deg: number): number => {
  const a = ((deg % 360) + 360) % 360
  return a > 180 ? a - 360 : a
}
