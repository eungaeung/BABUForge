import { defaultsFor, MODEL, NOISE_SCHEDULES, SAMPLERS } from './models'
import type { UcPreset } from './presets'
import { fitResolution } from './resolution'
import type { ImageSource, RefSend } from '../references'
import type { VibeSend } from '../vibes'

export interface CharacterPrompt {
  /** The library card and its name, kept with the image for searching. Not sent to NovelAI. */
  cardId?: number
  name?: string
  prompt: string
  negativePrompt: string
  enabled: boolean
  /** Where the character stands (0–1 from the top-left), used when `useCoords` is on. */
  center?: CharacterCenter
}

export interface CharacterCenter {
  x: number
  y: number
}

/** NovelAI's position grid: five columns and rows at 0.1, 0.3, 0.5, 0.7, 0.9. */
export const GRID_STEPS = [0.1, 0.3, 0.5, 0.7, 0.9] as const

/**
 * Where character `i` of `n` stands before the user places it: spread left to right across the
 * middle row (on grid cells for V4.5), so characters never start on top of each other.
 */
export function defaultCenter(i: number, n: number, snap: boolean): CharacterCenter {
  return sanitizeCenter({ x: (i + 1) / (n + 1), y: 0.5 }, snap)!
}

/** V4.5 takes grid cells only; V5 takes any position. Values are rounded to 0.01. */
export function sanitizeCenter(input: unknown, snap: boolean): CharacterCenter | undefined {
  const o = (input && typeof input === 'object' ? input : null) as Record<string, unknown> | null
  if (!o || typeof o.x !== 'number' || typeof o.y !== 'number' || !Number.isFinite(o.x) || !Number.isFinite(o.y)) return undefined
  const fit = (v: number): number => {
    const c = Math.min(1, Math.max(0, v))
    if (!snap) return Math.round(c * 100) / 100
    return GRID_STEPS.reduce((best, s) => (Math.abs(s - c) < Math.abs(best - c) ? s : best), 0.5 as number)
  }
  return { x: fit(o.x), y: fit(o.y) }
}

/** Everything one generation needs. Prompts here are final text (fragments already resolved). */
export interface GenerationParams {
  model: string
  prompt: string
  negativePrompt: string
  characters: CharacterPrompt[]
  width: number
  height: number
  steps: number
  cfgScale: number
  cfgRescale: number
  sampler: string
  /** V4.5 only. */
  noiseSchedule: string
  /** V4.5 only. */
  variety: boolean
  ucPreset: UcPreset
  qualityToggle: boolean
  /** V5 only. */
  transparentBackground: boolean
  /** null = random for each image. */
  seed: number | null
  /** Characters stand where their `center` says instead of "AI's Choice". */
  useCoords: boolean
  /** Filled by the core when a job is built; never taken from API input. */
  references?: RefSend[]
  source?: ImageSource
  /** Vibe transfer (V4.5). Encoded just before sending. */
  vibes?: VibeSend[]
}

export const DEFAULT_PARAMS: GenerationParams = {
  model: MODEL.v5Curated,
  prompt: '',
  negativePrompt: '',
  characters: [],
  width: 832,
  height: 1216,
  ...defaultsFor(MODEL.v5Curated),
  cfgRescale: 0,
  sampler: 'k_euler_ancestral',
  noiseSchedule: 'karras',
  variety: false,
  ucPreset: 0,
  qualityToggle: true,
  transparentBackground: false,
  seed: null,
  useCoords: false
}

/** NovelAI seeds are unsigned 32-bit. */
export const MAX_SEED = 4294967295

const clamp = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback

/** Validates input from outside (API, metadata). Unknown fields are dropped. */
export function sanitizeParams(input: unknown): GenerationParams {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const str = (v: unknown, fallback: string): string => (typeof v === 'string' ? v : fallback)
  const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback)
  const model = KNOWN_MODELS.has(str(o.model, '')) ? (o.model as string) : DEFAULT_PARAMS.model
  const res = fitResolution(clamp(o.width, 64, 4096, DEFAULT_PARAMS.width), clamp(o.height, 64, 4096, DEFAULT_PARAMS.height))
  const uc = clamp(o.ucPreset, 0, 4, 0)
  const chars = Array.isArray(o.characters) ? o.characters : []
  return {
    model,
    prompt: str(o.prompt, ''),
    negativePrompt: str(o.negativePrompt, ''),
    characters: chars.slice(0, 32).map((c) => {
      const r = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>
      const center = sanitizeCenter(r.center, !model.startsWith('nai-diffusion-5-'))
      return { ...(Number.isInteger(r.cardId) ? { cardId: r.cardId as number } : {}), ...(typeof r.name === 'string' && r.name ? { name: r.name } : {}), prompt: str(r.prompt, ''), negativePrompt: str(r.negativePrompt, ''), enabled: bool(r.enabled, true), ...(center ? { center } : {}) }
    }),
    width: res.width,
    height: res.height,
    steps: Math.round(clamp(o.steps, 1, 50, defaultsFor(model).steps)),
    cfgScale: clamp(o.cfgScale, 0, 10, defaultsFor(model).cfgScale),
    cfgRescale: clamp(o.cfgRescale, 0, 1, 0),
    sampler: SAMPLERS.some((s) => s.id === o.sampler) ? (o.sampler as string) : DEFAULT_PARAMS.sampler,
    noiseSchedule: (NOISE_SCHEDULES as readonly string[]).includes(str(o.noiseSchedule, ''))
      ? (o.noiseSchedule as string)
      : DEFAULT_PARAMS.noiseSchedule,
    variety: bool(o.variety, false),
    ucPreset: Math.round(uc) as UcPreset,
    qualityToggle: bool(o.qualityToggle, true),
    transparentBackground: bool(o.transparentBackground, false),
    seed: o.seed === null || o.seed === undefined ? null : Math.round(clamp(o.seed, 0, MAX_SEED - 1, 0)),
    useCoords: bool(o.useCoords, false)
  }
}

const KNOWN_MODELS = new Set<string>(Object.values(MODEL))

export function randomSeed(): number {
  return Math.floor(Math.random() * MAX_SEED)
}
