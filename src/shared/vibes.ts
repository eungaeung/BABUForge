import { isV5 } from './nai/models'

/**
 * Vibe transfer (V4.5 only). An image is first encoded by NovelAI (`/ai/encode-vibe`, 2 Anlas
 * per image, model and "information extracted" value); the encoding is cached and sent with
 * each generation in `reference_image_multiple`, with its strength.
 */

export interface VibeItem {
  id: number
  folderId: number | null
  name: string
  /** How strongly the vibe steers the image (0–1). */
  strength: number
  /** How much of the image is taken over (0.01–1). Changing it needs a new encoding. */
  infoExtracted: number
  /** "model|ie" keys that already have an encoding (no charge to send them). */
  encoded: string[]
}

/** A vibe as sent with one job. */
export interface VibeSend {
  id: number
  imagePath: string
  strength: number
  infoExtracted: number
}

export const VIBE_ENCODE_COST = 2
/** NovelAI takes up to 16 vibes; from the fifth on, each costs 2 Anlas per image. */
export const MAX_VIBES = 16
export const FREE_VIBES = 4
export const EXTRA_VIBE_COST = 2

export const DEFAULT_VIBE = { strength: 0.6, infoExtracted: 1 }

export function vibesAllowed(model: string): boolean {
  return !isV5(model)
}

export function clampVibe(v: { strength?: unknown; infoExtracted?: unknown }): { strength: number; infoExtracted: number } {
  const num = (x: unknown, d: number): number => (typeof x === 'number' && Number.isFinite(x) ? x : d)
  return {
    strength: Math.round(Math.min(1, Math.max(0, num(v.strength, DEFAULT_VIBE.strength))) * 100) / 100,
    infoExtracted: Math.round(Math.min(1, Math.max(0.01, num(v.infoExtracted, DEFAULT_VIBE.infoExtracted))) * 100) / 100
  }
}

/** Cache key of one encoding. Inpainting sends the encoding made for the base model. */
export function encodingKey(model: string, infoExtracted: number): string {
  return `${model.replace(/-inpainting$/, '')}|${infoExtracted.toFixed(2)}`
}

export function sanitizeVibeSends(input: unknown): VibeSend[] {
  if (!Array.isArray(input)) return []
  return input
    .filter((v): v is Record<string, unknown> => !!v && typeof v === 'object')
    .filter((v) => Number.isInteger(v.id) && typeof v.imagePath === 'string')
    .slice(0, MAX_VIBES)
    .map((v) => ({ id: v.id as number, imagePath: v.imagePath as string, ...clampVibe(v) }))
}
