/**
 * NovelAI image models and what each one supports.
 * Facts below come from the NovelAI web client's behavior (model ids, limits, defaults).
 */

export const MODEL = {
  v5Curated: 'nai-diffusion-5-curated',
  v5Full: 'nai-diffusion-5-full',
  /** "Medium" effort of V5 Full is a separate distilled model, not a request flag. */
  v5FullMedium: 'nai-diffusion-5-full-medium',
  v45Full: 'nai-diffusion-4-5-full',
  v45Curated: 'nai-diffusion-4-5-curated'
} as const

export type ModelId = (typeof MODEL)[keyof typeof MODEL]

/** Models shown in the picker. V5 Full Medium is reached through the effort toggle. */
export const MODEL_CHOICES: { id: ModelId; label: string }[] = [
  { id: MODEL.v5Curated, label: 'NAI Diffusion V5 Curated' },
  { id: MODEL.v5Full, label: 'NAI Diffusion V5 Full' },
  { id: MODEL.v45Full, label: 'NAI Diffusion V4.5 Full' },
  { id: MODEL.v45Curated, label: 'NAI Diffusion V4.5 Curated' }
]

export type Effort = 'high' | 'medium'

export function isV5(model: string): boolean {
  return model.startsWith('nai-diffusion-5-')
}

export function isV5Full(model: string): boolean {
  return model === MODEL.v5Full || model === MODEL.v5FullMedium
}

export function hasEffort(model: string): boolean {
  return isV5Full(model)
}

export function effortOf(model: string): Effort {
  return model === MODEL.v5FullMedium ? 'medium' : 'high'
}

export function withEffort(model: string, effort: Effort): string {
  if (!hasEffort(model)) return model
  return effort === 'medium' ? MODEL.v5FullMedium : MODEL.v5Full
}

/** The picker entry for a model id (Medium shows as V5 Full). */
export function pickerModel(model: string): string {
  return model === MODEL.v5FullMedium ? MODEL.v5Full : model
}

/** Settings that Medium effort forces, whatever the user picked. */
export const MEDIUM_FIXED = { steps: 14, sampler: 'k_euler_ancestral', ucPreset: 0 } as const

export function effectiveSteps(model: string, steps: number): number {
  return model === MODEL.v5FullMedium ? MEDIUM_FIXED.steps : steps
}

export interface ModelCaps {
  /** V4.5 only: noise schedule picker and Variety+. */
  noiseSchedule: boolean
  variety: boolean
  /** V5 only: native transparent background. */
  transparency: boolean
  maxCharacters: number
  /** Prompt token limit and which tokenizer counts it. */
  tokenLimit: number
  tokenizer: 't5' | 'qwen'
}

export function capsOf(model: string): ModelCaps {
  if (isV5(model)) {
    return {
      noiseSchedule: false,
      variety: false,
      transparency: true,
      maxCharacters: 32,
      tokenLimit: isV5Full(model) ? 1471 : 703,
      tokenizer: 'qwen'
    }
  }
  return {
    noiseSchedule: true,
    variety: true,
    transparency: false,
    maxCharacters: 6,
    tokenLimit: 512,
    tokenizer: 't5'
  }
}

export function defaultsFor(model: string): { steps: number; cfgScale: number } {
  return isV5(model) ? { steps: 23, cfgScale: 7 } : { steps: 28, cfgScale: 5 }
}

export const SAMPLERS: { id: string; label: string }[] = [
  { id: 'k_euler_ancestral', label: 'Euler Ancestral' },
  { id: 'k_euler', label: 'Euler' },
  { id: 'k_dpmpp_2s_ancestral', label: 'DPM++ 2S Ancestral' },
  { id: 'k_dpmpp_2m_sde', label: 'DPM++ 2M SDE' },
  { id: 'k_dpmpp_2m', label: 'DPM++ 2M' },
  { id: 'k_dpmpp_sde', label: 'DPM++ SDE' }
]

export const NOISE_SCHEDULES = ['karras', 'exponential', 'polyexponential'] as const
