import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '@core/core'
import { NaiHttpError, type generateStream } from '@core/nai/client'
import type { Cipher } from '@core/secrets'
import type { Subscription } from '@shared/nai/cost'
import { DEFAULT_PARAMS, type GenerationParams } from '@shared/nai/params'
import { MODEL } from '@shared/nai/models'
import type { CoreEvent, QueueJob } from '@shared/api'

const cipher: Cipher = { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() }
const OPUS: Subscription = {
  tier: 'opus',
  expired: false,
  anlas: 0,
  usage: { percent: 80, purchasedPercent: 0, isNegative: false, timeUntilNextPercent: 600 }
}
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])

const dirs: string[] = []
const cores: Core[] = []
afterEach(() => {
  for (const c of cores.splice(0)) c.close()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function setup(opts: { sub?: Subscription | null; generate?: typeof generateStream } = {}): { core: Core; events: CoreEvent[]; seeds: number[] } {
  const dir = mkdtempSync(join(tmpdir(), 'babu-q-'))
  dirs.push(dir)
  const seeds: number[] = []
  const core = createCore({
    version: 't',
    dataDir: dir,
    picturesDir: dir,
    cipher,
    queue: {
      subscription: async () => (opts.sub === undefined ? OPUS : opts.sub),
      sleep: async () => {},
      generate:
        opts.generate ??
        (async (_token, payload) => {
          seeds.push(payload.parameters.seed as number)
          return PNG
        })
    }
  })
  core.tokens.write('pst-test')
  cores.push(core)
  const events: CoreEvent[] = []
  core.events.subscribe((e) => events.push(e))
  return { core, events, seeds }
}

const params = (patch: Partial<GenerationParams> = {}): GenerationParams => ({ ...DEFAULT_PARAMS, prompt: '1girl', ...patch })

async function settle(core: Core): Promise<QueueJob[]> {
  for (let i = 0; i < 200; i++) {
    const jobs = core.queue.list()
    if (jobs.every((j) => !['pending', 'running'].includes(j.status))) return jobs
    await new Promise((r) => setTimeout(r, 5))
  }
  throw new Error('queue did not settle')
}

describe('generation queue', () => {
  it('saves every image of a batch and advances a fixed seed', async () => {
    const { core, seeds } = setup()
    await core.queue.enqueue(params({ seed: 100 }), 3)
    const [job] = await settle(core)
    expect(job).toMatchObject({ status: 'done', done: 3, total: 3 })
    expect(seeds).toEqual([100, 101, 102])
    const saved = core.images.list('basic')
    expect(saved).toHaveLength(3)
    for (const img of saved) {
      expect(existsSync(img.path)).toBe(true)
      expect([...readFileSync(img.path)]).toEqual([...PNG])
    }
    // Same second, same seed would collide; names must still be unique.
    expect(new Set(saved.map((s) => s.path)).size).toBe(3)
  })

  it('refuses a paid request when free-only is on', async () => {
    const { core } = setup()
    await expect(core.queue.enqueue(params({ width: 1024, height: 1536 }), 1)).rejects.toThrow('무료 범위가 아니라')
    expect(core.queue.list()).toHaveLength(0)
  })

  it('refuses V5 when the gauge is unknown', async () => {
    const { core } = setup({ sub: { ...OPUS, usage: undefined } })
    await expect(core.queue.enqueue(params({ model: MODEL.v5Curated }), 1)).rejects.toThrow('V5 Opus 게이지')
  })

  it('sends paid requests when free-only is off', async () => {
    const { core } = setup({ sub: null })
    core.settings.update({ freeOnly: false })
    await core.queue.enqueue(params({ width: 1024, height: 1536 }), 1)
    expect((await settle(core))[0]!.status).toBe('done')
  })

  it('stops a batch when the gauge runs out midway', async () => {
    let calls = 0
    const { core } = setup()
    const sub = { ...OPUS, usage: { ...OPUS.usage! } }
    // Gauge is fine for the enqueue check and the first image, then empty.
    ;(core.queue as unknown as { deps: { subscription: () => Promise<Subscription> } }).deps.subscription = async () => {
      calls++
      return calls <= 2 ? OPUS : { ...sub, usage: { ...sub.usage, percent: 0 } }
    }
    await core.queue.enqueue(params({ model: MODEL.v5Curated }), 5)
    const [job] = await settle(core)
    expect(job!.status).toBe('failed')
    expect(job!.done).toBe(1)
  })

  it('retries 429 and then succeeds', async () => {
    let n = 0
    const { core } = setup({
      generate: async () => {
        if (n++ < 2) throw new NaiHttpError('busy', 429, 10)
        return PNG
      }
    })
    await core.queue.enqueue(params(), 1)
    expect((await settle(core))[0]!.status).toBe('done')
    expect(n).toBe(3)
  })

  it('does not retry a 400 or a network error', async () => {
    let n = 0
    const { core } = setup({
      generate: async () => {
        n++
        throw new TypeError('fetch failed')
      }
    })
    await core.queue.enqueue(params(), 2)
    const [job] = await settle(core)
    expect(job!.status).toBe('failed')
    expect(job!.error).toContain('fetch failed')
    expect(n).toBe(1)
  })

  it('cancel stops the rest of the batch', async () => {
    let release: () => void = () => {}
    const { core } = setup({
      generate: (_t, _p, _c, signal) =>
        new Promise((resolve, reject) => {
          release = () => resolve(PNG)
          signal?.addEventListener('abort', () => reject(new Error('aborted')))
        })
    })
    await core.queue.enqueue(params(), 5)
    await new Promise((r) => setTimeout(r, 10))
    core.queue.cancel()
    release()
    const [job] = await settle(core)
    expect(job!.status).toBe('cancelled')
    expect(job!.done).toBe(0)
  })

  it('requires a token', async () => {
    const { core } = setup()
    core.tokens.clear()
    await expect(core.queue.enqueue(params(), 1)).rejects.toThrow('NAI 토큰')
  })
})
