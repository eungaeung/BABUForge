/**
 * Pixel tools for the paint editor. The picture is a stack of layers; the bottom one starts as
 * the original image. Effect pens (mosaic, blur) "reveal" another canvas through the brush: a
 * pixelated or blurred copy of what is visible. The eraser reveals the original on the bottom
 * layer and clears pixels on the layers above it.
 */

export { floodMask } from '@shared/flood-fill'

export type PaintTool = 'pen' | 'pencil' | 'airbrush' | 'eraser' | 'mosaic' | 'blur' | 'fill' | 'rect' | 'lasso' | 'move' | 'text' | 'picker'

/** How a layer mixes with what is below it (canvas composite modes). */
export type BlendMode = 'source-over' | 'multiply' | 'screen' | 'overlay'

export const BLEND_MODES: { id: BlendMode; label: string }[] = [
  { id: 'source-over', label: '보통' },
  { id: 'multiply', label: '곱하기' },
  { id: 'screen', label: '스크린' },
  { id: 'overlay', label: '오버레이' }
]

export interface BrushSettings {
  size: number
  /** 0–1 */
  opacity: number
  color: string
  /** Mosaic block size in pixels. */
  block: number
  /** Blur radius in pixels. */
  blur: number
  /** Use pen pressure to scale the size. */
  pressure: boolean
  /** Fill tool: how different a color may be (0–255) and still be filled. */
  tolerance: number
  /** Pen edge: 100 = hard round dab, lower = the edge fades out over more of the radius. */
  hardness: number
  /** Pencil: how much of the width is solid; the rest is grain. */
  pencilHardness?: number
  /** Airbrush: how much of the width is even before it fades out. */
  airHardness?: number
}

type HardnessKey = 'hardness' | 'pencilHardness' | 'airHardness'

/** Pen, pencil and airbrush keep their own hardness. */
export const HARDNESS: Partial<Record<PaintTool, { key: HardnessKey; def: number; hint: string }>> = {
  pen: { key: 'hardness', def: 100, hint: '100이면 단단한 원, 낮출수록 가장자리가 부드러움' },
  pencil: { key: 'pencilHardness', def: 60, hint: '높을수록 꽉 찬 선, 낮출수록 거친 질감' },
  airbrush: { key: 'airHardness', def: 0, hint: '높을수록 가운데가 고르고 가장자리가 또렷함' }
}

export function hardnessOf(s: BrushSettings, tool: PaintTool): number {
  const h = HARDNESS[tool]
  return h ? (s[h.key] ?? h.def) : 100
}

export const DEFAULT_BRUSH: BrushSettings = { size: 12, opacity: 1, color: '#222222', block: 14, blur: 10, pressure: true, tolerance: 32, hardness: 100 }

export function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

/** A copy of `src` made of solid blocks. */
export function mosaicOf(src: HTMLCanvasElement, block: number): HTMLCanvasElement {
  const b = Math.max(2, Math.round(block))
  const small = makeCanvas(Math.max(1, Math.ceil(src.width / b)), Math.max(1, Math.ceil(src.height / b)))
  const sctx = small.getContext('2d')!
  sctx.imageSmoothingEnabled = true
  sctx.imageSmoothingQuality = 'medium'
  sctx.drawImage(src, 0, 0, small.width, small.height)
  const out = makeCanvas(src.width, src.height)
  const octx = out.getContext('2d')!
  octx.imageSmoothingEnabled = false
  octx.drawImage(small, 0, 0, small.width * b, small.height * b)
  return out
}

/** A blurred copy of `src`. */
export function blurOf(src: HTMLCanvasElement, radius: number): HTMLCanvasElement {
  const out = makeCanvas(src.width, src.height)
  const ctx = out.getContext('2d')!
  ctx.filter = `blur(${Math.max(1, radius)}px)`
  ctx.drawImage(src, 0, 0)
  ctx.filter = 'none'
  return out
}

/**
 * Draws one dab of the brush at (x, y).
 * - pen: hard round, full opacity per dab
 * - pencil: small hard square-ish, slightly textured
 * - airbrush: soft radial gradient with low flow, builds up
 * - reveal tools: copy `reveal` through a round mask
 */
export function dab(
  ctx: CanvasRenderingContext2D,
  tool: PaintTool,
  x: number,
  y: number,
  size: number,
  s: BrushSettings,
  reveal?: HTMLCanvasElement
): void {
  const r = Math.max(0.5, size / 2)
  ctx.save()
  if (tool === 'airbrush') {
    // Equal circles would paint nothing, so a fully hard airbrush keeps a thin soft rim.
    const g = ctx.createRadialGradient(x, y, (r * Math.min(98, hardnessOf(s, tool))) / 100, x, y, r)
    g.addColorStop(0, hexA(s.color, 0.12 * s.opacity))
    g.addColorStop(1, hexA(s.color, 0))
    ctx.fillStyle = g
    ctx.fillRect(x - r, y - r, r * 2, r * 2)
  } else if (tool === 'pencil') {
    ctx.globalAlpha = 0.85 * s.opacity
    ctx.fillStyle = s.color
    // A few jittered pixels give a graphite feel.
    for (let i = 0; i < Math.max(2, r * 1.5); i++) {
      const a = Math.random() * Math.PI * 2
      const d = Math.random() * r
      ctx.fillRect(Math.round(x + Math.cos(a) * d), Math.round(y + Math.sin(a) * d), 1, 1)
    }
    const solid = hardnessOf(s, tool) / 100
    if (solid > 0) {
      ctx.beginPath()
      ctx.arc(x, y, Math.max(0.5, r * solid), 0, Math.PI * 2)
      ctx.fill()
    }
  } else if (tool === 'eraser' && !reveal) {
    // Upper layers: erasing makes pixels transparent.
    ctx.globalCompositeOperation = 'destination-out'
    ctx.globalAlpha = s.opacity
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()
  } else if (reveal && (tool === 'eraser' || tool === 'mosaic' || tool === 'blur')) {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.clip()
    ctx.globalAlpha = s.opacity
    ctx.drawImage(reveal, x - r, y - r, r * 2, r * 2, x - r, y - r, r * 2, r * 2)
  } else if ((s.hardness ?? 100) < 100) {
    // Soft pen: full color up to the hard part, then fading to the edge.
    const g = ctx.createRadialGradient(x, y, (r * (s.hardness ?? 100)) / 100, x, y, r)
    g.addColorStop(0, hexA(s.color, s.opacity))
    g.addColorStop(1, hexA(s.color, 0))
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()
  } else {
    ctx.globalAlpha = s.opacity
    ctx.fillStyle = s.color
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

/** Dabs along a segment so fast strokes stay continuous. */
export function strokeSegment(
  ctx: CanvasRenderingContext2D,
  tool: PaintTool,
  from: { x: number; y: number; size: number },
  to: { x: number; y: number; size: number },
  s: BrushSettings,
  reveal?: HTMLCanvasElement
): void {
  const dist = Math.hypot(to.x - from.x, to.y - from.y)
  // Airbrush lays dabs further apart so its flow stays soft.
  const spacing = Math.max(0.5, Math.min(from.size, to.size) * (tool === 'airbrush' ? 0.25 : 0.15))
  const steps = Math.max(1, Math.ceil(dist / spacing))
  for (let i = 1; i <= steps; i++) {
    const t = i / steps
    dab(ctx, tool, from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t, from.size + (to.size - from.size) * t, s, reveal)
  }
}

export function hexA(hex: string, alpha: number): string {
  const h = hex.replace('#', '')
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
}

export interface Adjust {
  brightness: number
  contrast: number
  saturation: number
  hue: number
}

export const NO_ADJUST: Adjust = { brightness: 100, contrast: 100, saturation: 100, hue: 0 }

export function adjustFilter(a: Adjust): string {
  return `brightness(${a.brightness}%) contrast(${a.contrast}%) saturate(${a.saturation}%) hue-rotate(${a.hue}deg)`
}

/** Bakes a color adjustment into the canvas. */
export function applyAdjust(canvas: HTMLCanvasElement, a: Adjust): void {
  const copy = makeCanvas(canvas.width, canvas.height)
  copy.getContext('2d')!.drawImage(canvas, 0, 0)
  const ctx = canvas.getContext('2d')!
  ctx.save()
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.filter = adjustFilter(a)
  ctx.drawImage(copy, 0, 0)
  ctx.restore()
}

export interface TextSpec {
  text: string
  x: number
  y: number
  size: number
  color: string
  outline: string | null
  vertical: boolean
  font: string
  bold: boolean
  italic: boolean
  /** Extra space between letters, in pixels (may be negative). */
  spacing: number
  /** Degrees, clockwise. */
  rotation: number
}

export const DEFAULT_TEXT: Omit<TextSpec, 'text' | 'x' | 'y'> = {
  size: 48,
  color: '#ffffff',
  outline: '#000000',
  vertical: false,
  font: "'Malgun Gothic', sans-serif",
  bold: false,
  italic: false,
  spacing: 0,
  rotation: 0
}

export function fontOf(t: Pick<TextSpec, 'size' | 'font' | 'bold' | 'italic'>): string {
  return `${t.italic ? 'italic ' : ''}${t.bold ? 'bold ' : ''}${t.size}px ${t.font}`
}

/**
 * Draws text with its top-left corner at (x, y), rotated around that point. Vertical text stacks
 * characters top to bottom, columns right to left.
 */
export function drawText(ctx: CanvasRenderingContext2D, t: TextSpec): void {
  ctx.save()
  ctx.translate(t.x, t.y)
  ctx.rotate((t.rotation * Math.PI) / 180)
  ctx.font = fontOf(t)
  ctx.fillStyle = t.color
  ctx.textBaseline = 'top'
  ctx.lineJoin = 'round'
  ctx.letterSpacing = t.vertical ? '0px' : `${t.spacing}px`
  const lines = t.text.split('\n')
  const put = (ch: string, x: number, y: number): void => {
    if (t.outline) {
      ctx.strokeStyle = t.outline
      ctx.lineWidth = Math.max(2, t.size / 8)
      ctx.strokeText(ch, x, y)
    }
    ctx.fillText(ch, x, y)
  }
  if (t.vertical) {
    const step = t.size * 1.1 + t.spacing
    lines.forEach((line, col) => {
      ;[...line].forEach((ch, i) => put(ch, -col * t.size * 1.15, i * step))
    })
  } else {
    lines.forEach((line, i) => put(line, 0, i * t.size * 1.25))
  }
  ctx.restore()
}

/**
 * Whether (px, py) is on the text: the box around it, rotated with it. `ctx` is only used to
 * measure.
 */
export function hitsText(ctx: CanvasRenderingContext2D, t: TextSpec, px: number, py: number): boolean {
  ctx.save()
  ctx.font = fontOf(t)
  ctx.letterSpacing = t.vertical ? '0px' : `${t.spacing}px`
  const lines = t.text.split('\n')
  const pad = Math.max(4, t.size / 8)
  let box: { x: number; y: number; w: number; h: number }
  if (t.vertical) {
    const longest = Math.max(1, ...lines.map((l) => [...l].length))
    box = { x: -(lines.length - 1) * t.size * 1.15, y: 0, w: (lines.length - 1) * t.size * 1.15 + t.size, h: longest * (t.size * 1.1 + t.spacing) }
  } else {
    box = { x: 0, y: 0, w: Math.max(t.size / 2, ...lines.map((l) => ctx.measureText(l).width)), h: lines.length * t.size * 1.25 }
  }
  ctx.restore()
  const a = (-t.rotation * Math.PI) / 180
  const dx = px - t.x
  const dy = py - t.y
  const x = dx * Math.cos(a) - dy * Math.sin(a)
  const y = dx * Math.sin(a) + dy * Math.cos(a)
  return x >= box.x - pad && x <= box.x + box.w + pad && y >= box.y - pad && y <= box.y + box.h + pad
}

/** A canvas of `color` where the mask is set. */
export function maskCanvas(mask: Uint8Array, w: number, h: number, color: string, alpha: number): HTMLCanvasElement {
  const c = makeCanvas(w, h)
  const ctx = c.getContext('2d')!
  const img = ctx.createImageData(w, h)
  const hex = color.replace('#', '')
  const n = parseInt(hex.length === 3 ? hex.split('').map((ch) => ch + ch).join('') : hex, 16)
  const r = (n >> 16) & 255
  const g = (n >> 8) & 255
  const b = n & 255
  const a = Math.round(alpha * 255)
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue
    const p = i * 4
    img.data[p] = r
    img.data[p + 1] = g
    img.data[p + 2] = b
    img.data[p + 3] = a
  }
  ctx.putImageData(img, 0, 0)
  return c
}
