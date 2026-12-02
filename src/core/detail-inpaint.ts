import sharp from 'sharp'
import type { SourceRegion } from '@shared/references'

/**
 * 세부 인페인트: a region of the source is sent enlarged, and the result is shrunk back and pasted
 * over the source. Regions are in source pixels; a mask of another size is scaled to match.
 */

/** The region clamped to an image of `width`×`height`. */
export function clampRegion(r: SourceRegion, width: number, height: number): SourceRegion {
  const x = Math.max(0, Math.min(width - 1, r.x))
  const y = Math.max(0, Math.min(height - 1, r.y))
  return { x, y, w: Math.max(1, Math.min(width - x, r.w)), h: Math.max(1, Math.min(height - y, r.h)) }
}

/** Cuts the region out of an image. `ref` is the size the region was measured on (the source). */
export async function cropRegion(data: Buffer, r: SourceRegion, ref?: { width: number; height: number }): Promise<Buffer> {
  const meta = await sharp(data).metadata()
  const W = meta.width ?? 1
  const H = meta.height ?? 1
  const sx = ref ? W / ref.width : 1
  const sy = ref ? H / ref.height : 1
  const c = clampRegion({ x: Math.round(r.x * sx), y: Math.round(r.y * sy), w: Math.round(r.w * sx), h: Math.round(r.h * sy) }, W, H)
  return sharp(data).extract({ left: c.x, top: c.y, width: c.w, height: c.h }).png().toBuffer()
}

/**
 * Alpha of raw RGBA pixels set to fully clear / fully solid where it is one step off, in place.
 * NovelAI hides metadata in the lowest alpha bit, so its solid pixels are 254 or 255 and its clear
 * ones 0 or 1 (the web client repairs its sources the same way). Clear pixels also lose their
 * hidden color: lossy WebP fills it with smears around outlines.
 */
export function cleanAlpha(rgba: Buffer): Buffer {
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3]!
    if (a <= 1) rgba.fill(0, i, i + 4)
    else if (a >= 254) rgba[i + 3] = 255
  }
  return rgba
}

/** Share of see-through pixels from which a picture counts as transparent. */
const TRANSPARENT_SHARE = 0.0002

/**
 * Whether an image has see-through parts. Ordinary V5 pictures have alpha too: 254 from the hidden
 * metadata, and a few stray pixels below that (up to 22 of a million seen, down to 234).
 */
export async function hasTransparency(data: Buffer): Promise<boolean> {
  if (!(await sharp(data).metadata()).hasAlpha) return false
  const alpha = await sharp(data).toColourspace('srgb').ensureAlpha().extractChannel(3).raw().toBuffer()
  let clear = 0
  for (const a of alpha) if (a < 250) clear++
  return clear > alpha.length * TRANSPARENT_SHARE
}

/** Mask as a 0..255 weight per pixel at `width`×`height`, its edges softened by `soften` pixels. */
async function maskWeights(mask: Buffer, width: number, height: number, soften = 1.5): Promise<Buffer> {
  return sharp(mask).flatten({ background: '#000000' }).greyscale().resize(width, height, { fit: 'fill' }).blur(soften).extractChannel(0).raw().toBuffer()
}

/**
 * `base` (RGBA) takes `top` (RGBA) where the weight is high. Colors count by their alpha, so what
 * is hidden under clear pixels never shows along the edge between the two.
 */
function blendInto(base: Buffer, top: Buffer, weight: Buffer): void {
  for (let i = 0; i < weight.length; i++) {
    const w = weight[i]! / 255
    if (w === 0) continue
    const o = i * 4
    const over = top[o + 3]! * w
    const under = base[o + 3]! * (1 - w)
    const alpha = over + under
    for (let c = 0; c < 3; c++) base[o + c] = alpha ? Math.round((top[o + c]! * over + base[o + c]! * under) / alpha) : 0
    base[o + 3] = Math.round(alpha)
  }
}

/** PNG from raw RGBA; drops the alpha channel when every pixel is opaque. */
async function encodeRgba(data: Buffer, width: number, height: number): Promise<Buffer> {
  let opaque = true
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 255) {
      opaque = false
      break
    }
  }
  const img = sharp(data, { raw: { width, height, channels: 4 } })
  return (opaque ? img.removeAlpha() : img).png().toBuffer()
}

/**
 * Pastes a 세부 인페인트 result back: shrunk to the region and blended in where the mask is painted
 * (edges softened a little so no seam shows). Returns a PNG the size of the source.
 * Transparency is kept: outside the painted part the source pixels stay as they were, alpha included.
 */
export async function composeDetail(result: Uint8Array, source: Buffer, mask: Buffer, region: SourceRegion): Promise<Buffer> {
  const meta = await sharp(source).metadata()
  const W = meta.width ?? 1
  const H = meta.height ?? 1
  const r = clampRegion(region, W, H)
  const piece = cleanAlpha(await sharp(result).resize(r.w, r.h, { fit: 'fill' }).toColourspace('srgb').ensureAlpha().raw().toBuffer())
  const weight = await maskWeights(await cropRegion(mask, r, { width: W, height: H }), r.w, r.h)
  const full = cleanAlpha(await sharp(source).toColourspace('srgb').ensureAlpha().raw().toBuffer())
  const cut = Buffer.alloc(r.w * r.h * 4)
  for (let y = 0; y < r.h; y++) full.copy(cut, y * r.w * 4, ((r.y + y) * W + r.x) * 4, ((r.y + y) * W + r.x + r.w) * 4)
  blendInto(cut, piece, weight)
  for (let y = 0; y < r.h; y++) cut.copy(full, ((r.y + y) * W + r.x) * 4, y * r.w * 4, (y + 1) * r.w * 4)
  return encodeRgba(full, W, H)
}

/**
 * Inpainting on a source with a transparent background: lays the source, alpha included, back over
 * everything that was not regenerated. What was regenerated keeps the alpha NovelAI gave it.
 * - `mask` is the painted mask or the one that was sent.
 * - `soften` is how far its edges blend, in pixels.
 * Returns a PNG the size of the result.
 */
export async function composeInpaint(result: Uint8Array, source: Buffer, mask: Buffer, soften = 1.5): Promise<Buffer> {
  const meta = await sharp(result).metadata()
  const W = meta.width ?? 1
  const H = meta.height ?? 1
  const base = cleanAlpha(await sharp(source).resize(W, H, { fit: 'fill' }).toColourspace('srgb').ensureAlpha().raw().toBuffer())
  const top = cleanAlpha(await sharp(result).toColourspace('srgb').ensureAlpha().raw().toBuffer())
  blendInto(base, top, await maskWeights(mask, W, H, soften))
  return encodeRgba(base, W, H)
}
