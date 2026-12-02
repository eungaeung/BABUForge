import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '@core/core'
import { compactPayload } from '@core/queue'
import { buildPayload, type NaiPayload } from '@shared/nai/payload'
import { directorCost, estimateCost, type Subscription } from '@shared/nai/cost'
import { DEFAULT_PARAMS } from '@shared/nai/params'
import { MODEL } from '@shared/nai/models'
import { DEFAULT_WORKSPACE, newBlock } from '@shared/workspace'
import { encodingKey } from '@shared/vibes'

const OPUS: Subscription = { tier: 'opus', expired: false, anlas: 999, usage: { percent: 50, purchasedPercent: 0, isNegative: false, timeUntilNextPercent: 60 } }
const png = (w: number, h: number, color = '#3c6'): Promise<Buffer> => sharp({ create: { width: w, height: h, channels: 3, background: color } }).png().toBuffer()

let core: Core
let dir: string
let sent: NaiPayload[]
let encodes: { ie: number; model: string }[]

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'babu-vibes-'))
  sent = []
  encodes = []
  const out = await png(832, 1216)
  core = createCore({
    version: 't',
    dataDir: dir,
    picturesDir: dir,
    cipher: { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() },
    queue: {
      subscription: async () => OPUS,
      sleep: async () => {},
      generate: async (_t, p) => {
        sent.push(p)
        return out
      },
      encodeVibe: async (_img, ie, model) => {
        encodes.push({ ie, model })
        return Buffer.from(`enc-${model}-${ie}`).toString('base64')
      }
    }
  })
  core.tokens.write('pst-x')
  core.settings.update({ freeOnly: false })
})
afterEach(() => {
  core.close()
  rmSync(dir, { recursive: true, force: true })
})

const settle = async (): Promise<void> => {
  for (let i = 0; i < 300 && core.queue.list().some((j) => ['pending', 'running'].includes(j.status)); i++) await new Promise((r) => setTimeout(r, 10))
}

const generate = async (patch: Partial<typeof DEFAULT_WORKSPACE>, count = 1): Promise<void> => {
  const ws = { ...structuredClone(DEFAULT_WORKSPACE), blocks: [newBlock('메인', '1girl')], ...patch }
  ws.params = { ...ws.params, ...(patch.params ?? {}) }
  core.workspaces.put('main', ws)
  const { snapshotWorkspace } = await import('@core/workspace')
  const job = snapshotWorkspace(core.workspaces.get('main'), core.characters, core.fragments, {}, core.refs, core.vibes)
  await core.queue.enqueue(job.base, count, { make: job.make })
  await settle()
}

describe('vibe transfer', () => {
  it('stores the image without metadata and keeps settings in range', async () => {
    const v = await core.vibes.create(null, 'blue', await png(64, 64))
    expect(v).toMatchObject({ name: 'blue', strength: 0.6, infoExtracted: 1, encoded: [] })
    expect(core.vibes.update(v.id, { strength: 3, infoExtracted: 0 })).toMatchObject({ strength: 1, infoExtracted: 0.01 })
    expect(core.trees.vibe.data().items.map((i) => i.name)).toEqual(['blue'])
  })

  it('encodes once per model and value, then sends the cached encoding', async () => {
    const v = await core.vibes.create(null, 'v', await png(64, 64))
    core.vibes.update(v.id, { strength: 0.4, infoExtracted: 0.7 })
    await generate({ vibeIds: [v.id], params: { ...DEFAULT_WORKSPACE.params, model: MODEL.v45Full } }, 2)
    expect(encodes).toEqual([{ ie: 0.7, model: MODEL.v45Full }])
    expect(sent).toHaveLength(2)
    const p = sent[0]!.parameters
    expect(p.reference_image_multiple).toEqual([Buffer.from(`enc-${MODEL.v45Full}-0.7`).toString('base64')])
    expect(p.reference_strength_multiple).toEqual([0.4])
    expect(core.vibes.get(v.id)!.encoded).toEqual([encodingKey(MODEL.v45Full, 0.7)])
    // A second job reuses the stored encoding.
    await generate({ vibeIds: [v.id], params: { ...DEFAULT_WORKSPACE.params, model: MODEL.v45Full } })
    expect(encodes).toHaveLength(1)
  })

  it('is not sent to V5', async () => {
    const v = await core.vibes.create(null, 'v', await png(64, 64))
    await generate({ vibeIds: [v.id], params: { ...DEFAULT_WORKSPACE.params, model: MODEL.v5Full } })
    expect(encodes).toEqual([])
    expect(sent[0]!.parameters.reference_image_multiple).toBeUndefined()
  })

  it('refuses vibes together with character references', async () => {
    const v = await core.vibes.create(null, 'v', await png(64, 64))
    const r = core.refs.create(null, 'r', await png(64, 64), 'r.png')
    await expect(
      generate({ vibeIds: [v.id], referenceIds: [r.id], params: { ...DEFAULT_WORKSPACE.params, model: MODEL.v45Full } })
    ).rejects.toThrow('함께 보낼 수 없습니다')
  })

  it('counts encoding and extra vibes in the free-only guard', async () => {
    core.settings.update({ freeOnly: true })
    const v = await core.vibes.create(null, 'v', await png(64, 64))
    await expect(generate({ vibeIds: [v.id], params: { ...DEFAULT_WORKSPACE.params, model: MODEL.v45Full, width: 832, height: 1216, steps: 28 } })).rejects.toThrow(
      '무료 범위가 아니라'
    )
    const est = estimateCost({ model: MODEL.v45Full, width: 832, height: 1216, steps: 28, count: 2, vibeCount: 6, vibeEncodes: 1 }, OPUS)
    // 2 for the encoding, then 2 vibes over four × 2 Anlas × 2 images.
    expect(est.vibeCost).toBe(2 + 2 * 2 * 2)
  })

  it('puts encodings in the payload and keeps them out of the stored request', () => {
    const p = buildPayload({ ...DEFAULT_PARAMS, model: MODEL.v45Full, prompt: 'x' }, 1, { vibes: [{ encoding: 'A'.repeat(5000), strength: 0.5 }] })
    expect(p.parameters.reference_strength_multiple).toEqual([0.5])
    expect(p.parameters.normalize_reference_strength_multiple).toBe(true)
    expect(compactPayload(p)).toContain('[5000 chars]')
  })
})

describe('director tools', () => {
  it('prices tools like the web client (832×1216, Opus)', () => {
    expect(directorCost('lineart', 832, 1216, OPUS)).toBe(0)
    expect(directorCost('bg-removal', 832, 1216, OPUS)).toBe(65)
    expect(directorCost('upscale', 832, 1216, OPUS)).toBe(1)
    expect(directorCost('lineart', 832, 1216, null)).toBeGreaterThan(0)
  })

  it('refuses a paid tool when only free use is allowed', async () => {
    core.settings.update({ freeOnly: true })
    const { mkdirSync, writeFileSync } = await import('node:fs')
    mkdirSync(core.defaultMainDir(), { recursive: true })
    const src = join(core.defaultMainDir(), 'a.png')
    writeFileSync(src, await png(832, 1216))
    const { buildApp, KEY_HEADER } = await import('@core/server')
    const res = await buildApp(core, 'k', () => 4103).request('http://127.0.0.1:4103/api/director/run', {
      method: 'POST',
      headers: { host: '127.0.0.1:4103', [KEY_HEADER]: 'k', 'content-type': 'application/json' },
      body: JSON.stringify({ path: src, tool: 'bg-removal', options: {} })
    })
    // Background removal costs 65 Anlas even on Opus, so nothing is sent.
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: string }).error).toContain('65 Anlas')
  })
})
