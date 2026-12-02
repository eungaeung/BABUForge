import { deflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { readPngText, writePngText } from '@core/png-meta'
import { parseNaiMetadata } from '@shared/nai/metadata'
import { buildPayload } from '@shared/nai/payload'
import { DEFAULT_PARAMS } from '@shared/nai/params'
import { MODEL } from '@shared/nai/models'

/** Smallest valid PNG: signature, IHDR 1×1, IDAT, IEND. CRCs are not checked by the reader. */
function tinyPng(): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    return Buffer.concat([len, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)])
  }
  const ihdr = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0])
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.from([0, 0, 0, 0]))),
    chunk('IEND', Buffer.alloc(0))
  ])
}

describe('png text', () => {
  it('writes and reads UTF-8 text back', () => {
    const png = writePngText(tinyPng(), { Description: '1girl, "안녕"', Comment: '{"a":1}' })
    expect(readPngText(png)).toEqual({ Description: '1girl, "안녕"', Comment: '{"a":1}' })
  })

  it('returns nothing for non-PNG data', () => {
    expect(readPngText(new Uint8Array([1, 2, 3]))).toEqual({})
  })
})

describe('NovelAI metadata', () => {
  it('recovers what the user typed from a sent payload', () => {
    const params = {
      ...DEFAULT_PARAMS,
      model: MODEL.v5Full,
      prompt: '1girl, smile',
      negativePrompt: 'bad hands',
      ucPreset: 3 as const,
      qualityToggle: true,
      seed: 42,
      characters: [{ prompt: 'boy', negativePrompt: 'ugly', enabled: true }]
    }
    const p = buildPayload(params, 42).parameters
    const meta = parseNaiMetadata({
      Source: 'NovelAI Diffusion V5 Full 1234ABCD',
      Description: '1girl, smile',
      Comment: JSON.stringify({ ...p, prompt: buildPayload(params, 42).input, uc: p.negative_prompt })
    })
    expect(meta).toMatchObject({
      prompt: '1girl, smile',
      negativePrompt: 'bad hands',
      ucPreset: 3,
      qualityToggle: true,
      model: MODEL.v5Full,
      seed: 42,
      width: 832,
      height: 1216,
      characters: [{ prompt: 'boy', negativePrompt: 'ugly' }]
    })
  })

  it('treats an unknown negative as preset None', () => {
    const meta = parseNaiMetadata({ Comment: JSON.stringify({ uc: 'my own negative', prompt: 'x' }) })
    expect(meta.negativePrompt).toBe('my own negative')
    expect(meta.ucPreset).toBe(4)
    expect(meta.qualityToggle).toBe(false)
  })
})
