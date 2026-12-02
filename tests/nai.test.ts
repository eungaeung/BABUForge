import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { encode } from '@msgpack/msgpack'
import { describe, expect, it } from 'vitest'
import { buildPayload, varietySigma } from '@shared/nai/payload'
import { DEFAULT_PARAMS, sanitizeParams, type GenerationParams } from '@shared/nai/params'
import { MODEL } from '@shared/nai/models'
import { QUALITY_SUFFIX, withUcPreset, type UcPreset } from '@shared/nai/presets'
import { applyAutoText, quotedPhrases, splitSections } from '@shared/nai/auto-text'
import { estimateCost, type Subscription } from '@shared/nai/cost'
import { fitResolution } from '@shared/nai/resolution'
import { parseSubscription, readFrames } from '@core/nai/client'

const p = (patch: Partial<GenerationParams>): GenerationParams => ({ ...DEFAULT_PARAMS, ...patch })

/**
 * Web-client captures kept by the NAIS3 project (outside this repo). Read in place, never copied.
 * The suite is skipped when the folder is not there.
 */
// Captures of the NovelAI web client's requests. They are not part of this repository; the tests
// below run only where BABU_NAI_FIXTURES (or the default folder next to the repository) has them.
const FIXTURES = process.env['BABU_NAI_FIXTURES'] ?? join(__dirname, '..', '..', '_feature-inventory', 'upstream', 'tests', 'fixtures')
const T2I = [
  'nai-web-t2i-default.json',
  'nai-web-t2i-coords.json',
  'nai-web-t2i-2char.json',
  'nai-web-t2i-quality.json',
  'nai-web-t2i-uc-humanfocus.json',
  'nai-web-t2i-uc-light.json',
  'nai-web-t2i-uc-none.json',
  'nai-web-t2i-variety.json',
  'nai-web-t2i-variety-1024.json'
]
const load = (name: string): any => JSON.parse(readFileSync(join(FIXTURES, name), 'utf8'))

describe.skipIf(!existsSync(FIXTURES))('payload matches NovelAI web captures (V4.5 Full)', () => {
  for (const name of T2I) {
    it(name, () => {
      const captured = load(name)
      const q = captured.parameters
      const ucPreset = q.ucPreset as UcPreset
      // Undo the client-side merges to recover what the user typed.
      const prompt = q.qualityToggle ? (captured.input as string).slice(0, -QUALITY_SUFFIX.length) : captured.input
      const presetOnly = withUcPreset('', ucPreset, captured.model, prompt)
      const negative =
        presetOnly && (q.negative_prompt as string).startsWith(presetOnly + ', ')
          ? (q.negative_prompt as string).slice(presetOnly.length + 2)
          : presetOnly === q.negative_prompt
            ? ''
            : q.negative_prompt
      const params = p({
        model: captured.model,
        prompt,
        negativePrompt: negative,
        characters: (q.characterPrompts as { prompt: string; uc: string; center: { x: number; y: number } }[]).map((c) => ({
          prompt: c.prompt,
          negativePrompt: c.uc,
          enabled: true,
          center: c.center
        })),
        useCoords: q.use_coords === true,
        width: q.width,
        height: q.height,
        steps: q.steps,
        cfgScale: q.scale,
        cfgRescale: q.cfg_rescale,
        sampler: q.sampler,
        noiseSchedule: q.noise_schedule,
        variety: q.skip_cfg_above_sigma !== null,
        ucPreset,
        qualityToggle: q.qualityToggle
      })
      const built = buildPayload(params, q.seed, { stream: q.stream === 'msgpack' })
      expect(built).toEqual(captured)
    })
  }
})

describe('payload: V5', () => {
  it('sends params v4, preset hints and karras; no Variety+', () => {
    const b = buildPayload(p({ model: MODEL.v5Curated, noiseSchedule: 'exponential', variety: true }), 1)
    expect(b.parameters.params_version).toBe(4)
    expect(b.parameters.tag_hint_qt).toBe(1)
    expect(b.parameters.tag_hint_uc_preset).toBe(2)
    expect(b.parameters.noise_schedule).toBe('karras')
    expect('skip_cfg_above_sigma' in b.parameters).toBe(false)
  })

  it('V5 Full adds nsfw to the negative unless the prompt has it; Curated does not', () => {
    const full = buildPayload(p({ model: MODEL.v5Full, prompt: '1girl' }), 1)
    expect((full.parameters.negative_prompt as string).startsWith('nsfw, lowres')).toBe(true)
    const fullNsfw = buildPayload(p({ model: MODEL.v5Full, prompt: '1girl, nsfw' }), 1)
    expect((fullNsfw.parameters.negative_prompt as string).startsWith('lowres')).toBe(true)
    const curated = buildPayload(p({ model: MODEL.v5Curated, prompt: '1girl' }), 1)
    expect((curated.parameters.negative_prompt as string).startsWith('lowres')).toBe(true)
  })

  it('Medium effort forces steps, sampler and Heavy preset, drops negatives and cfg_rescale', () => {
    const b = buildPayload(
      p({
        model: MODEL.v5FullMedium,
        steps: 40,
        sampler: 'k_dpmpp_2m',
        ucPreset: 4,
        negativePrompt: 'xyzneg',
        cfgRescale: 0.4,
        characters: [{ prompt: 'girl', negativePrompt: 'ugly', enabled: true }]
      }),
      1
    )
    expect(b.parameters.steps).toBe(14)
    expect(b.parameters.sampler).toBe('k_euler_ancestral')
    expect(b.parameters.ucPreset).toBe(0)
    expect(b.parameters.negative_prompt).not.toContain('xyzneg')
    expect('cfg_rescale' in b.parameters).toBe(false)
    expect(b.parameters.characterPrompts).toEqual([{ prompt: 'girl', uc: '', center: { x: 0.5, y: 0.5 }, enabled: true }])
  })

  it('transparent background adds the tag and alpha hints', () => {
    const b = buildPayload(p({ model: MODEL.v5Curated, prompt: '1girl', qualityToggle: false, transparentBackground: true }), 1)
    expect(b.input).toBe('1girl, transparent background')
    expect(b.parameters.straight_alpha).toBe(true)
    expect(b.parameters.tag_hint_transparent_background).toBe(true)
  })

  it('applies Auto Text after the quality tags on V5 only', () => {
    const v5 = buildPayload(p({ model: MODEL.v5Curated, prompt: '1girl, sign, "안녕"' }), 1)
    expect(v5.input).toBe(`1girl, sign, "안녕"${QUALITY_SUFFIX}, teXt: 안녕`)
    const v45 = buildPayload(p({ model: MODEL.v45Full, prompt: '1girl, "hello"' }), 1)
    expect(v45.input).toBe(`1girl, "hello"${QUALITY_SUFFIX}`)
  })

  it('keeps at most 32 enabled characters and skips empty ones', () => {
    const chars = Array.from({ length: 40 }, (_, i) => ({ prompt: `c${i}`, negativePrompt: '', enabled: true }))
    chars[0]!.prompt = '  '
    const b = buildPayload(p({ model: MODEL.v5Curated, characters: chars }), 1)
    expect((b.parameters.characterPrompts as unknown[]).length).toBe(32)
    expect((b.parameters.characterPrompts as { prompt: string }[])[0]!.prompt).toBe('c1')
  })

  it('strips # comment lines from every prompt', () => {
    const b = buildPayload(
      p({ prompt: '# note\n1girl', qualityToggle: false, characters: [{ prompt: '#x\nboy', negativePrompt: '', enabled: true }] }),
      1
    )
    expect(b.input).toBe('1girl')
    expect((b.parameters.characterPrompts as { prompt: string }[])[0]!.prompt).toBe('boy')
  })
})

describe('Variety+ sigma', () => {
  it('scales with resolution', () => {
    expect(varietySigma(832, 1216)).toBe(58)
    expect(varietySigma(1024, 1024)).toBeCloseTo(59.04722600415217, 12)
  })
})

describe('auto text', () => {
  it('respects a user Text: marker', () => {
    expect(applyAutoText('a, Text: hi, "x"', [])).toBe('a, Text: hi, "x"')
  })
  it('only touches the first section and keeps escaped bars', () => {
    expect(splitSections('a | b ||c|d|| e')).toEqual(['a ', ' b ||c|d|| e'])
    expect(applyAutoText('a "one" | b "two"', [])).toBe('a "one", teXt: one| b "two"')
  })
  it('reads character quotes after the base ones', () => {
    expect(applyAutoText('a "x"', [{ prompt: 'girl "y"', enabled: true }, { prompt: '"z"', enabled: false }])).toBe(
      'a "x", teXt: x\n\ny'
    )
  })
  it('does not treat apostrophes in words as quotes', () => {
    expect(quotedPhrases("don't stop 'go now' it's")).toEqual(['go now'])
  })
})

describe('cost', () => {
  const opus: Subscription = {
    tier: 'opus',
    expired: false,
    anlas: 100,
    usage: { percent: 50, purchasedPercent: 0, isNegative: false, timeUntilNextPercent: 600 }
  }

  it('is free for Opus at 1024² and 28 steps', () => {
    const e = estimateCost({ model: MODEL.v45Full, width: 832, height: 1216, steps: 28, count: 5 }, opus)
    expect(e.free).toBe(true)
    expect(e.total).toBe(0)
  })

  it('V5 needs a known, non-empty gauge', () => {
    const input = { model: MODEL.v5Curated, width: 832, height: 1216, steps: 23, count: 1 }
    expect(estimateCost(input, opus).usesGauge).toBe(true)
    const { usage: _, ...noGauge } = opus
    expect(estimateCost(input, noGauge).misses).toEqual(['v5-gauge'])
    const empty = { ...opus, usage: { ...opus.usage!, percent: 0 } }
    expect(estimateCost(input, empty).free).toBe(false)
  })

  it('charges outside the free range and 1.5× on V5', () => {
    const v45 = estimateCost({ model: MODEL.v45Full, width: 1024, height: 1536, steps: 28, count: 2 }, opus)
    expect(v45.misses).toEqual(['resolution'])
    expect(v45.perImage).toBe(Math.ceil(2.951823174884865e-6 * 1572864 + 5.753298233447344e-7 * 1572864 * 28))
    expect(v45.total).toBe(v45.perImage * 2)
    const v5 = estimateCost({ model: MODEL.v5Curated, width: 1024, height: 1536, steps: 28, count: 1 }, opus)
    expect(v5.perImage).toBe(Math.ceil(v45.perImage * 1.5))
  })

  it('Medium effort counts 14 steps', () => {
    const e = estimateCost({ model: MODEL.v5FullMedium, width: 832, height: 1216, steps: 50, count: 1 }, opus)
    expect(e.misses).toEqual([])
  })

  it('without a subscription nothing is free', () => {
    expect(estimateCost({ model: MODEL.v45Full, width: 512, height: 512, steps: 10, count: 1 }, null).free).toBe(false)
  })
})

describe('resolution', () => {
  it('snaps to 64 and keeps the edited side under 3 Mi pixels', () => {
    expect(fitResolution(830, 1210)).toEqual({ width: 832, height: 1216 })
    expect(fitResolution(4000, 2000, 'width')).toEqual({ width: 4032, height: 768 })
  })
})

describe('sanitizeParams', () => {
  it('drops junk and clamps values', () => {
    const s = sanitizeParams({ model: 'evil', steps: 999, width: 10_000, height: 10, seed: -5, sampler: 'x', extra: 1 })
    expect(s.model).toBe(DEFAULT_PARAMS.model)
    expect(s.steps).toBe(50)
    expect(s.width * s.height).toBeLessThanOrEqual(3 * 1024 * 1024)
    expect(s.seed).toBe(0)
    expect(s.sampler).toBe(DEFAULT_PARAMS.sampler)
    expect('extra' in s).toBe(false)
  })
})

describe('subscription', () => {
  const now = Date.UTC(2026, 10, 28) / 1000
  it('reads tier, Anlas and the V5 gauge', () => {
    const s = parseSubscription(
      {
        tier: 3,
        expiresAt: now + 1000,
        trainingStepsLeft: { fixedTrainingStepsLeft: 10, purchasedTrainingSteps: 5 },
        usage: { percent: 42, isNegative: false, timeUntilNextPercent: 300 }
      },
      now * 1000
    )
    expect(s).toEqual({
      tier: 'opus',
      expired: false,
      anlas: 15,
      usage: { percent: 42, purchasedPercent: 0, isNegative: false, timeUntilNextPercent: 300 }
    })
  })
  it('treats an expired subscription as paper', () => {
    const s = parseSubscription({ tier: 3, expiresAt: now - 1 }, now * 1000)
    expect(s.tier).toBe('paper')
    expect(s.expired).toBe(true)
    expect(s.usage).toBeUndefined()
  })
})

describe('stream frames', () => {
  const frame = (msg: unknown): Uint8Array => {
    const body = encode(msg)
    const out = new Uint8Array(4 + body.length)
    new DataView(out.buffer).setUint32(0, body.length)
    out.set(body, 4)
    return out
  }
  const streamOf = (chunks: Uint8Array[]): ReadableStream<Uint8Array> =>
    new ReadableStream({
      start(c) {
        for (const ch of chunks) c.enqueue(ch)
        c.close()
      }
    })

  it('reports steps and returns the final image across split chunks', async () => {
    const all = new Uint8Array([
      ...frame({ event_type: 'intermediate', step_ix: 0, image: new Uint8Array([1]) }),
      ...frame({ event_type: 'final', image: new Uint8Array([0x89, 0x50, 9]) })
    ])
    const steps: number[] = []
    const out = await readFrames(streamOf([all.slice(0, 3), all.slice(3, 11), all.slice(11)]), {
      onStep: (s) => steps.push(s)
    })
    expect(steps).toEqual([0])
    expect([...out]).toEqual([0x89, 0x50, 9])
  })

  it('throws on an error frame', async () => {
    await expect(readFrames(streamOf([frame({ error: 'bad' })]))).rejects.toThrow('bad')
  })

  it('throws when no final image arrives', async () => {
    await expect(readFrames(streamOf([frame({ event_type: 'intermediate', step_ix: 0 })]))).rejects.toThrow()
  })
})
