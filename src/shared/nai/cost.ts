import { effectiveSteps, isV5, MODEL } from './models'
import { FREE_MAX_PIXELS } from './resolution'
import { EXTRA_VIBE_COST, FREE_VIBES, VIBE_ENCODE_COST } from '../vibes'

/**
 * Anlas estimate, following the price function in the NovelAI web client:
 *   base = ceil(2.951823174884865e-6·px + 5.753298233447344e-7·px·steps·k)
 *   k = 1/1.06521739 for V5 Full Medium, else 1. V5 costs 1.5× base. Minimum 2 per image.
 * Free ("Opus free") when: active Opus, px ≤ 1024², steps ≤ 28, and for V5 the Opus usage
 * gauge must be known and not exhausted. Each image is its own request, so the condition holds
 * per image and a whole batch is free when one image is.
 */

export interface Subscription {
  tier: 'paper' | 'tablet' | 'scroll' | 'opus'
  /** Subscription exists but has expired. Benefits are gone. */
  expired: boolean
  anlas: number
  /** V5 Opus gauge. Missing when unknown or not Opus. */
  usage?: OpusUsage
}

export interface OpusUsage {
  percent: number
  /** Extra Usage bought on top of the regular gauge. */
  purchasedPercent: number
  isNegative: boolean
  /** Seconds until the gauge gains the next 1%. 0 = not refilling. */
  timeUntilNextPercent: number
}

export function usageDepleted(u: OpusUsage): boolean {
  return u.isNegative || Math.max(0, u.percent) + Math.max(0, u.purchasedPercent) <= 0
}

export type FreeMiss = 'not-opus' | 'v5-gauge' | 'resolution' | 'steps' | 'references' | 'vibes'

export interface CostInput {
  model: string
  width: number
  height: number
  steps: number
  count: number
  /** References sent with each image (5 Anlas each, even when the image itself is free). */
  refCount?: number
  /** I2I / inpainting strength; scales the image cost. */
  strength?: number
  /** Vibes sent with each image; from the fifth on each costs 2 Anlas per image. */
  vibeCount?: number
  /** Vibes that still need encoding (2 Anlas once each). */
  vibeEncodes?: number
}

export function freeMisses(input: CostInput, sub: Subscription | null): FreeMiss[] {
  const misses: FreeMiss[] = []
  const opus = sub !== null && sub.tier === 'opus' && !sub.expired
  if (!opus) misses.push('not-opus')
  else if (isV5(input.model) && (!sub.usage || usageDepleted(sub.usage))) misses.push('v5-gauge')
  if (input.width * input.height > FREE_MAX_PIXELS) misses.push('resolution')
  if (effectiveSteps(input.model, input.steps) > 28) misses.push('steps')
  return misses
}

export interface CostEstimate {
  perImage: number
  total: number
  free: boolean
  /** V5 free generations draw from the Opus gauge instead of Anlas. */
  usesGauge: boolean
  misses: FreeMiss[]
  /** Anlas spent on references alone. */
  refCost: number
  /** Anlas spent on vibe encoding and extra vibes. */
  vibeCost: number
}

export function estimateCost(input: CostInput, sub: Subscription | null): CostEstimate {
  const px = Math.max(input.width * input.height, 65536)
  const steps = effectiveSteps(input.model, input.steps)
  const k = input.model === MODEL.v5FullMedium ? 1 / 1.06521739 : 1
  let base = Math.ceil(2.951823174884865e-6 * px + 5.753298233447344e-7 * px * steps * k)
  if (isV5(input.model)) base *= 1.5
  const perImage = Math.max(Math.ceil(base * (input.strength ?? 1)), 2)
  const misses = freeMisses(input, sub)
  const imageFree = misses.length === 0
  const refCost = (input.refCount ?? 0) * 5 * input.count
  const vibeCost = (input.vibeEncodes ?? 0) * VIBE_ENCODE_COST + Math.max(0, (input.vibeCount ?? 0) - FREE_VIBES) * EXTRA_VIBE_COST * input.count
  const total = (imageFree ? 0 : perImage * input.count) + refCost + vibeCost
  const extra: FreeMiss[] = [...(refCost ? (['references'] as const) : []), ...(vibeCost ? (['vibes'] as const) : [])]
  return {
    perImage,
    total,
    free: total === 0,
    usesGauge: imageFree && isV5(input.model),
    misses: [...misses, ...extra],
    refCost,
    vibeCost
  }
}

export const FREE_MISS_TEXT: Record<FreeMiss, string> = {
  'not-opus': 'Opus 구독이 아니거나 구독 정보를 확인하지 못했습니다',
  'v5-gauge': 'V5 Opus 게이지가 비었거나 확인하지 못했습니다',
  resolution: '해상도가 1024×1024 픽셀을 넘습니다',
  steps: '스텝이 28을 넘습니다',
  references: '레퍼런스는 장당 하나에 5 Anlas가 듭니다',
  vibes: '바이브 인코딩(처음 한 번 2 Anlas)이나 5개째부터의 바이브에 Anlas가 듭니다'
}

/** NovelAI's director tools (`/ai/augment-image`) and the V5 Curated 2× upscaler. */
export type DirectorTool = 'upscale' | 'bg-removal' | 'lineart' | 'sketch' | 'colorize' | 'emotion' | 'declutter' | 'declutter-keep-bubbles'

/**
 * Director tool cost. The web client scales the input to 1–3 megapixels and prices it as a
 * 28-step V4.5 image; Opus free use applies, except for background removal, which costs
 * 3× that plus 5 and is never free. The V5 Curated upscaler costs a flat 1 Anlas.
 */
export function directorCost(tool: DirectorTool, width: number, height: number, sub: Subscription | null): number {
  if (tool === 'upscale') return 1
  let w = width
  let h = height
  if (w <= 0 || h <= 0) return 0
  const MAX = 3_145_728
  const MIN = 1_048_576
  if (w * h > MAX) {
    const r = Math.sqrt(MAX / (w * h))
    w = Math.floor(w * r)
    h = Math.floor(h * r)
  }
  if (w * h < MIN) {
    const r = Math.sqrt(MIN / (w * h))
    w = Math.floor(w * r)
    h = Math.floor(h * r)
  }
  const bg = tool === 'bg-removal'
  const est = estimateCost({ model: MODEL.v45Full, width: w, height: h, steps: 28, count: 1 }, bg ? null : sub)
  return bg ? est.perImage * 3 + 5 : est.total
}
