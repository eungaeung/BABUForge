import { MODEL } from './models'
import { QUALITY_SUFFIX, withUcPreset, type UcPreset } from './presets'

/**
 * Turns NovelAI PNG text entries into fields the prompt panel can take.
 * The prompt in the file is what was sent, so client-side merges are undone where they can be
 * recognized: the quality suffix and the UC preset text.
 */

export interface ParsedMetadata {
  prompt?: string
  negativePrompt?: string
  characters?: { prompt: string; negativePrompt: string }[]
  model?: string
  width?: number
  height?: number
  seed?: number
  steps?: number
  cfgScale?: number
  cfgRescale?: number
  sampler?: string
  noiseSchedule?: string
  ucPreset?: UcPreset
  qualityToggle?: boolean
  /** Source / Software text, shown as is. */
  source?: string
  /** Every text entry from the file. */
  raw: Record<string, string>
}

export type MetadataField = Exclude<keyof ParsedMetadata, 'raw' | 'source'>

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

/** Best guess from the Source text. Curated vs Full cannot always be told apart. */
export function modelFromSource(source: string | undefined): string | undefined {
  if (!source) return undefined
  const s = source.toLowerCase()
  if (s.includes('v5')) return s.includes('curated') ? MODEL.v5Curated : MODEL.v5Full
  if (s.includes('v4.5')) return s.includes('curated') ? MODEL.v45Curated : MODEL.v45Full
  return undefined
}

function splitUc(negative: string, model: string | undefined, prompt: string): { negative: string; preset?: UcPreset } {
  const models = model ? [model] : [MODEL.v5Full, MODEL.v5Curated, MODEL.v45Full]
  // Longest preset first so Human Focus wins over Heavy, which it starts with.
  for (const preset of [3, 0, 1] as UcPreset[]) {
    for (const m of models) {
      const text = withUcPreset('', preset, m, prompt)
      if (!text) continue
      if (negative === text) return { negative: '', preset }
      if (negative.startsWith(text + ', ')) return { negative: negative.slice(text.length + 2), preset }
    }
  }
  return { negative }
}

export function parseNaiMetadata(raw: Record<string, string>): ParsedMetadata {
  const out: ParsedMetadata = { raw }
  let c: Record<string, unknown> = {}
  try {
    c = JSON.parse(raw.Comment ?? '{}') as Record<string, unknown>
  } catch {
    // Not NovelAI JSON; keep what the plain fields give.
  }
  out.source = raw.Source ?? raw.Software
  out.model = modelFromSource(raw.Source)

  const v4 = c.v4_prompt as { caption?: { base_caption?: string; char_captions?: { char_caption?: string }[] } } | undefined
  const v4n = c.v4_negative_prompt as typeof v4
  let prompt = str(v4?.caption?.base_caption) ?? str(c.prompt) ?? raw.Description
  if (prompt !== undefined) {
    if (prompt.endsWith(QUALITY_SUFFIX)) {
      prompt = prompt.slice(0, -QUALITY_SUFFIX.length)
      out.qualityToggle = true
    } else out.qualityToggle = false
    out.prompt = prompt
  }
  const negative = str(v4n?.caption?.base_caption) ?? str(c.uc)
  if (negative !== undefined) {
    const split = splitUc(negative, out.model, out.prompt ?? '')
    out.negativePrompt = split.negative
    out.ucPreset = split.preset ?? 4
  }
  const chars = v4?.caption?.char_captions ?? []
  const charNeg = v4n?.caption?.char_captions ?? []
  if (chars.length) out.characters = chars.map((ch, i) => ({ prompt: ch.char_caption ?? '', negativePrompt: charNeg[i]?.char_caption ?? '' }))

  out.width = num(c.width)
  out.height = num(c.height)
  out.seed = num(c.seed)
  out.steps = num(c.steps)
  out.cfgScale = num(c.scale)
  out.cfgRescale = num(c.cfg_rescale)
  out.sampler = str(c.sampler)
  out.noiseSchedule = str(c.noise_schedule)
  for (const k of Object.keys(out) as (keyof ParsedMetadata)[]) if (out[k] === undefined) delete out[k]
  return out
}
