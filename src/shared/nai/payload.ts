import { applyAutoText } from './auto-text'
import { capsOf, isV5, MEDIUM_FIXED, MODEL } from './models'
import { sanitizeCenter, type GenerationParams } from './params'
import { maxStrength, refsAllowed, typeForModel, type RefType } from '../references'
import { QUALITY_HINT, stripComments, UC_HINT, withQuality, withUcPreset } from './presets'

/**
 * Builds the JSON body for /ai/generate-image(-stream) the way the NovelAI web client does
 * for a text-to-image request. Third-party calls with a `pst-` Bearer token use plain JSON.
 *
 * Field facts (from the web client):
 * - UC preset text is merged on the client; `ucPreset` is sent as metadata only.
 * - The legacy `characterPrompts` array is sent next to `v4_prompt`.
 * - "AI's Choice" positioning = `use_coords: false` with every center at 0.5/0.5. With positions on,
 *   `use_coords: true` (in both places) and each character's center.
 * - V5 sends `params_version: 4`, preset hints, and always the karras schedule.
 * - V5 Full Medium forces steps 14, Euler Ancestral, Heavy preset, empty user negatives, and
 *   leaves out `cfg_rescale`.
 * - V5 always sends `straight_alpha` (the web's alpha mode, "Straight" by default), with or without
 *   the transparent background option. An image source keeps its transparency on V5; other models
 *   get it on white.
 * - Inpainting asks for `add_original_image: false` and puts the result together on the client.
 *   Here that is done for sources with transparency; for the others the server does it.
 * - Variety+ on V4.5: `skip_cfg_above_sigma = 58 × √(pixels / (832×1216))`.
 */

/** An encoded vibe ready to send. */
export interface PreparedVibe {
  encoding: string
  strength: number
}

export interface NaiPayload {
  input: string
  model: string
  action: 'generate' | 'img2img' | 'infill'
  parameters: Record<string, unknown>
}

export function varietySigma(width: number, height: number): number {
  return 58 * Math.sqrt((width * height) / (832 * 1216))
}

const CENTER = { x: 0.5, y: 0.5 }

/** A reference ready to send: image already fitted to the model's format. */
export interface PreparedRef {
  type: RefType
  strength: number
  fidelity: number
  imageBase64: string
}

export interface PreparedSource {
  imageBase64: string
  strength: number
  noise: number
  /** White = regenerate, on an 8 px grid, at the request size. */
  maskBase64?: string
  /** The image is sent with its transparency (V5 only). */
  alpha?: boolean
}

export function buildPayload(
  params: GenerationParams,
  seed: number,
  opts: { stream?: boolean; refs?: PreparedRef[]; source?: PreparedSource; vibes?: PreparedVibe[] } = {}
): NaiPayload {
  const v5 = isV5(params.model)
  const medium = params.model === MODEL.v5FullMedium
  const caps = capsOf(params.model)
  const p: GenerationParams = medium
    ? {
        ...params,
        steps: MEDIUM_FIXED.steps,
        sampler: MEDIUM_FIXED.sampler,
        ucPreset: MEDIUM_FIXED.ucPreset,
        negativePrompt: '',
        characters: params.characters.map((c) => ({ ...c, negativePrompt: '' }))
      }
    : params

  // V4.5 takes grid cells only, so free positions (set while on V5) snap to the nearest cell.
  const centerOf = (c: { center?: { x: number; y: number } }): { x: number; y: number } =>
    p.useCoords && c.center ? (sanitizeCenter(c.center, !v5) ?? CENTER) : CENTER
  const transparent = v5 && p.transparentBackground
  const userPrompt = stripComments(p.prompt)
  const base = transparent
    ? userPrompt
      ? `${userPrompt}, transparent background`
      : 'transparent background'
    : userPrompt
  const withQ = withQuality(base, p.qualityToggle)

  const chars = p.characters
    .map((c) => ({ ...c, prompt: stripComments(c.prompt), negativePrompt: stripComments(c.negativePrompt) }))
    .filter((c) => c.enabled && c.prompt.trim())
    .slice(0, caps.maxCharacters)

  const prompt = v5 ? applyAutoText(withQ, chars) : withQ
  const negative = withUcPreset(stripComments(p.negativePrompt), p.ucPreset, p.model, userPrompt)

  const src = opts.source
  const infill = !!src?.maskBase64
  // References: types this model takes, strength within its range, fidelity only where it exists.
  const refs = refsAllowed(p.model, infill)
    ? (opts.refs ?? []).flatMap((r) => {
        const type = typeForModel(r.type, p.model)
        if (!type) return []
        return [{ type, strength: Math.min(Math.max(r.strength, 0), maxStrength(p.model)), fidelity: v5 ? 1 : r.fidelity, image: r.imageBase64 }]
      })
    : []

  return {
    input: prompt,
    model: p.model,
    action: src ? (infill ? 'infill' : 'img2img') : 'generate',
    parameters: {
      params_version: v5 ? 4 : 3,
      width: p.width,
      height: p.height,
      scale: p.cfgScale,
      sampler: p.sampler,
      steps: p.steps,
      n_samples: 1,
      ...(src
        ? infill
          ? { noise: src.noise, request_type: 'NativeInfillingRequest', image: src.imageBase64, mask: src.maskBase64 }
          : {
              strength: src.strength,
              noise: src.noise,
              // The web client sends seed − 1 here.
              extra_noise_seed: Math.max(0, seed - 1),
              color_correct: false,
              image: src.imageBase64
            }
        : {}),
      ucPreset: p.ucPreset,
      qualityToggle: p.qualityToggle,
      ...(v5
        ? {
            tag_hint_qt: p.qualityToggle ? QUALITY_HINT.standard : QUALITY_HINT.none,
            tag_hint_uc_preset: UC_HINT[p.ucPreset],
            straight_alpha: true,
            ...(transparent ? { tag_hint_transparent_background: true } : {})
          }
        : {}),
      autoSmea: false,
      dynamic_thresholding: false,
      controlnet_strength: 1,
      legacy: false,
      add_original_image: !(infill && src?.alpha),
      ...(medium ? {} : { cfg_rescale: p.cfgRescale }),
      noise_schedule: v5 ? 'karras' : p.noiseSchedule,
      legacy_v3_extend: false,
      ...(caps.variety ? { skip_cfg_above_sigma: p.variety ? varietySigma(p.width, p.height) : null } : {}),
      use_coords: p.useCoords,
      normalize_reference_strength_multiple: true,
      inpaintImg2ImgStrength: infill ? src!.strength : 1,
      seed,
      v4_prompt: {
        caption: {
          base_caption: prompt,
          char_captions: chars.map((c) => ({ char_caption: c.prompt, centers: [centerOf(c)] }))
        },
        use_coords: p.useCoords,
        use_order: true
      },
      v4_negative_prompt: {
        caption: {
          base_caption: negative,
          char_captions: chars.map((c) => ({ char_caption: c.negativePrompt, centers: [centerOf(c)] }))
        }
      },
      characterPrompts: chars.map((c) => ({
        prompt: c.prompt,
        uc: c.negativePrompt,
        center: centerOf(c),
        enabled: true
      })),
      ...(refs.length
        ? {
            director_reference_descriptions: refs.map((r) => ({ caption: { base_caption: r.type, char_captions: [] }, legacy_uc: false })),
            director_reference_information_extracted: refs.map(() => 1),
            director_reference_strength_values: refs.map((r) => r.strength),
            director_reference_secondary_strength_values: refs.map((r) => 1 - r.fidelity),
            director_reference_images: refs.map((r) => r.image)
          }
        : {}),
      // Vibe transfer: encodings from /ai/encode-vibe (base64) and their strengths. V4.5 only.
      ...(!v5 && opts.vibes?.length
        ? {
            reference_image_multiple: opts.vibes.map((v) => v.encoding),
            reference_strength_multiple: opts.vibes.map((v) => v.strength)
          }
        : {}),
      negative_prompt: negative,
      deliberate_euler_ancestral_bug: false,
      prefer_brownian: true,
      image_format: 'png',
      ...(opts.stream ? { stream: 'msgpack' } : {})
    }
  }
}
