import { isV5, isV5Full } from './models'

/**
 * Text the NovelAI web client merges into prompts on the client side.
 * The preset index is also sent as metadata (`ucPreset`), but the server uses the merged text.
 */

/** 0 Heavy, 1 Light, 2 (Furry focus / unused), 3 Human Focus, 4 None */
export type UcPreset = 0 | 1 | 2 | 3 | 4

export const UC_PRESET_CHOICES: { id: UcPreset; label: string }[] = [
  { id: 0, label: 'Heavy' },
  { id: 1, label: 'Light' },
  { id: 3, label: 'Human Focus' },
  { id: 4, label: 'None' }
]

export const QUALITY_SUFFIX = ', very aesthetic, masterpiece, no text'

const HEAVY =
  'nsfw, lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page'
const HUMAN_EXTRA = ', @_@, mismatched pupils, glowing eyes, bad anatomy'
const V5_HEAVY = HEAVY.replace(/^nsfw, /, '')

const UC_V45: Record<UcPreset, string> = {
  0: HEAVY,
  1: 'nsfw, lowres, artistic error, scan artifacts, worst quality, bad quality, jpeg artifacts, multiple views, very displeasing, too many watermarks, negative space, blank page',
  2: '',
  3: HEAVY + HUMAN_EXTRA,
  4: ''
}

const UC_V5: Record<UcPreset, string> = {
  0: V5_HEAVY,
  1: 'lowres, bad hands, bad anatomy, artistic error, sepia, white haze, worst quality, very displeasing, jpeg artifacts, 0::ai-generated::',
  2: V5_HEAVY,
  3: V5_HEAVY + HUMAN_EXTRA,
  4: ''
}

/** V5 also sends preset hints as numbers. */
export const QUALITY_HINT = { none: 0, standard: 1 } as const
export const UC_HINT: Record<UcPreset, number> = { 0: 2, 1: 3, 2: 2, 3: 4, 4: 0 }

/** Lines starting with `#` are comments and are never sent. */
export function stripComments(text: string): string {
  return text
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('#'))
    .join('\n')
}

export function withQuality(prompt: string, on: boolean): string {
  return on ? prompt + QUALITY_SUFFIX : prompt
}

/**
 * Preset text goes before the user's negative, joined with ", ".
 * With a non-empty preset, V5 Full also puts `nsfw` first unless the positive asks for it.
 * Preset None sends the user's negative unchanged.
 */
export function withUcPreset(negative: string, preset: UcPreset, model: string, positive: string): string {
  const text = (isV5(model) ? UC_V5 : UC_V45)[preset]
  if (!text) return negative
  const merged = negative ? `${text}, ${negative}` : text
  if (isV5Full(model) && !positive.toLowerCase().includes('nsfw')) return `nsfw, ${merged}`
  return merged
}
