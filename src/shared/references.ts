import { isV5 } from './nai/models'

/**
 * Character / precise references ("레퍼런스"). Rules follow the NovelAI web client:
 * - V4.5: types character&style / character / style, strength 0–1, fidelity slider
 *   (sent as secondary strength = 1 − fidelity). Image padded onto a fixed canvas.
 * - V5: adds outfit references ("costume") and "prefer same outfit" variants, strength 0–5,
 *   no fidelity (sent as 1). Image scaled to cover the nearest ~1 MP bucket and center-cropped.
 * - V5 inpainting sends no references.
 * - Each reference costs 5 Anlas per image, even inside the Opus free range.
 */

export type RefType = 'character&style' | 'character' | 'style' | 'costume' | 'character_mainoutfit' | 'character&style_anyoutfit'

export interface RefSettings {
  type: RefType
  strength: number
  /** V4.5 only. */
  fidelity: number
}

export const DEFAULT_REF_SETTINGS: RefSettings = { type: 'character&style', strength: 0.6, fidelity: 1 }

export interface ReferenceItem {
  id: number
  folderId: number | null
  name: string
  settings: RefSettings
}

/** A reference to send: library ones by id, scene-only ones by file. */
export interface RefSend {
  imagePath: string
  settings: RefSettings
}

export const REF_COST = 5

export const BASE_TYPE_LABEL: Record<'character&style' | 'character' | 'style' | 'costume', string> = {
  'character&style': '캐릭터 & 스타일',
  character: '캐릭터',
  style: '스타일',
  costume: '의상 (V5)'
}

export function baseType(t: RefType): 'character&style' | 'character' | 'style' | 'costume' {
  if (t === 'character_mainoutfit') return 'character'
  if (t === 'character&style_anyoutfit') return 'character&style'
  return t
}

/** V5 "prefer same outfit": on = character_mainoutfit / character&style; off = character / character&style_anyoutfit. */
export function sameOutfit(t: RefType): boolean | null {
  if (t === 'character_mainoutfit' || t === 'character&style') return true
  if (t === 'character' || t === 'character&style_anyoutfit') return false
  return null
}

export function withBase(t: RefType, base: 'character&style' | 'character' | 'style' | 'costume'): RefType {
  const same = sameOutfit(t)
  if (base === 'character') return same ? 'character_mainoutfit' : 'character'
  if (base === 'character&style') return same === false ? 'character&style_anyoutfit' : 'character&style'
  return base
}

export function withSameOutfit(t: RefType, on: boolean): RefType {
  const b = baseType(t)
  if (b === 'character') return on ? 'character_mainoutfit' : 'character'
  if (b === 'character&style') return on ? 'character&style' : 'character&style_anyoutfit'
  return t
}

export function maxStrength(model: string): number {
  return isV5(model) ? 5 : 1
}

/** The type sent to this model, or null when this model skips the reference. */
export function typeForModel(t: RefType, model: string): RefType | null {
  if (isV5(model)) return t
  if (t === 'costume') return null
  return baseType(t)
}

/** V5 inpainting does not take references. */
export function refsAllowed(model: string, inpainting: boolean): boolean {
  return !(inpainting && isV5(model))
}

export function sanitizeRefSettings(input: unknown): RefSettings {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const types: RefType[] = ['character&style', 'character', 'style', 'costume', 'character_mainoutfit', 'character&style_anyoutfit']
  const num = (v: unknown, lo: number, hi: number, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d)
  return {
    type: types.includes(o.type as RefType) ? (o.type as RefType) : DEFAULT_REF_SETTINGS.type,
    strength: num(o.strength, 0, 5, DEFAULT_REF_SETTINGS.strength),
    fidelity: num(o.fidelity, 0, 1, DEFAULT_REF_SETTINGS.fidelity)
  }
}

const MP = 1024 * 1024

/** V5 buckets: for heights 4096…1024 (step 64) the widest multiple of 64 within 1 MP, plus mirrored landscape ones. */
export const REF_BUCKETS: readonly (readonly [number, number])[] = (() => {
  const portrait: [number, number][] = []
  for (let h = 4096; h >= 1024; h -= 64) portrait.push([Math.floor(MP / h / 64) * 64, h])
  const landscape = portrait
    .slice(0, -1)
    .reverse()
    .map(([w, h]): [number, number] => [h, w])
  return [...portrait, ...landscape]
})()

/** Nearest bucket by aspect (log scale), the cover-resize size, and the center crop. */
export function bucketFor(width: number, height: number): { w: number; h: number; rw: number; rh: number; left: number; top: number } {
  const a = Math.log(Math.max(1, width) / Math.max(1, height))
  let best = REF_BUCKETS[0]!
  for (const b of REF_BUCKETS) if (Math.abs(a - Math.log(b[0] / b[1])) < Math.abs(a - Math.log(best[0] / best[1]))) best = b
  const [w, h] = best
  const s = Math.max(w / width, h / height)
  const rw = Math.max(Math.floor(width * s + 0.5), w)
  const rh = Math.max(Math.floor(height * s + 0.5), h)
  return { w, h, rw, rh, left: Math.floor((rw - w) / 2), top: Math.floor((rh - h) / 2) }
}

/** V4.5 canvas by aspect: wide → 1536×1024, tall → 1024×1536, otherwise 1472×1472. */
export function canvasFor(width: number, height: number): { w: number; h: number } {
  const r = width / Math.max(1, height)
  return r > 1.2 ? { w: 1536, h: 1024 } : r < 1 / 1.2 ? { w: 1024, h: 1536 } : { w: 1472, h: 1472 }
}

/** Part of the source image in its own pixels. */
export interface SourceRegion {
  x: number
  y: number
  w: number
  h: number
}

/** Smallest region side 세부 인페인트 accepts, in source pixels. */
export const MIN_REGION = 32
/** Largest request NovelAI draws for free on Opus (pixels). */
const DETAIL_MAX_PIXELS = 1024 * 1024

/**
 * 세부 인페인트 request size for a region: the same shape, as large as the free limit allows
 * (1024×1024 pixels), each side a multiple of 64.
 */
export function detailSize(w: number, h: number): { width: number; height: number } {
  const s = Math.sqrt(DETAIL_MAX_PIXELS / Math.max(1, w * h))
  let width = Math.max(64, Math.floor((w * s) / 64) * 64)
  let height = Math.max(64, Math.floor((h * s) / 64) * 64)
  while (width * height > DETAIL_MAX_PIXELS) {
    if (width >= height) width -= 64
    else height -= 64
  }
  return { width, height }
}

/** Image-to-image source on a workspace. */
export interface ImageSource {
  path: string
  /** 0.01–0.99 for I2I; inpainting uses it as the inpaint strength. */
  strength: number
  noise: number
  /** Present for inpainting: white = regenerate. */
  maskPath?: string
  /**
   * 세부 인페인트: only this part of the source is sent, enlarged to `detailSize`, and the result is
   * shrunk back and pasted over the source where the mask is painted.
   */
  region?: SourceRegion
}

export function sanitizeSource(input: unknown): ImageSource | undefined {
  if (!input || typeof input !== 'object') return undefined
  const o = input as Record<string, unknown>
  if (typeof o.path !== 'string' || !o.path) return undefined
  const num = (v: unknown, lo: number, hi: number, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d)
  return {
    path: o.path,
    strength: num(o.strength, 0.01, 1, 0.7),
    noise: num(o.noise, 0, 0.99, 0),
    ...(typeof o.maskPath === 'string' && o.maskPath ? { maskPath: o.maskPath } : {}),
    ...(sanitizeRegion(o.region) && typeof o.maskPath === 'string' && o.maskPath ? { region: sanitizeRegion(o.region)! } : {})
  }
}

function sanitizeRegion(input: unknown): SourceRegion | undefined {
  if (!input || typeof input !== 'object') return undefined
  const r = input as Record<string, unknown>
  const n = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null)
  const x = n(r.x)
  const y = n(r.y)
  const w = n(r.w)
  const h = n(r.h)
  if (x === null || y === null || w === null || h === null || x < 0 || y < 0 || w < MIN_REGION || h < MIN_REGION) return undefined
  return { x, y, w, h }
}

/** Inpainting model for a generation model (V5 Curated uses the V4.5 Curated one). */
export function inpaintingModel(model: string): string {
  if (model === 'nai-diffusion-5-curated') return 'nai-diffusion-4-5-curated-inpainting'
  return model.endsWith('-inpainting') ? model : `${model}-inpainting`
}
