import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AccountRotation } from '@core/account-rotation'
import { createCore, type Core } from '@core/core'
import { DEFAULT_PARAMS } from '@shared/nai/params'

describe('AccountRotation', () => {
  it('offers the other accounts in order once the one in use made an image', () => {
    const r = new AccountRotation()
    expect(r.candidates(['a', 'b', 'c'], 'a')).toEqual([])
    r.used('a')
    expect(r.candidates(['a', 'b', 'c'], 'a')).toEqual(['b', 'c'])
    r.used('b')
    expect(r.candidates(['a', 'b', 'c'], 'b')).toEqual(['c', 'a'])
    // Picked by hand: that account makes the next image first.
    expect(r.candidates(['a', 'b', 'c'], 'a')).toEqual([])
    expect(r.candidates(['b'], 'b')).toEqual([])
  })
})

describe('교대 생성', () => {
  let core: Core
  let dir: string
  let used: string[]
  let waits: number[]
  /** Tokens whose account is not on Opus. */
  let paid: Set<string>

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'babu-rotate-'))
    used = []
    waits = []
    paid = new Set()
    core = createCore({
      version: 't',
      dataDir: dir,
      picturesDir: dir,
      cipher: { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() },
      queue: {
        subscription: async () => ({
          tier: paid.has(core.naiToken()) ? 'tablet' : 'opus',
          expired: false,
          anlas: 999,
          usage: { percent: 50, purchasedPercent: 0, isNegative: false, timeUntilNextPercent: 60 }
        }),
        sleep: async (ms) => void waits.push(ms),
        generate: async (token) => {
          used.push(token)
          return sharp({ create: { width: 64, height: 64, channels: 3, background: '#888' } }).png().toBuffer()
        }
      }
    })
    for (const t of ['t-a', 't-b', 't-c']) core.tokens.add(t, t)
    core.tokens.activate(core.tokens.list()[0]!.id)
    core.settings.update({ rotateOn: true, rotateSec: 10, rotateJitterPct: 20, delayMinMs: 500, delayMaxMs: 500 })
  })
  afterEach(() => {
    core.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const make = async (n: number): Promise<void> => {
    await core.queue.enqueue({ ...DEFAULT_PARAMS, prompt: '1girl', width: 832, height: 1216 }, n)
    for (let i = 0; i < 500 && core.queue.list().some((j) => ['pending', 'running'].includes(j.status)); i++) await new Promise((r) => setTimeout(r, 5))
  }

  it('makes one image per account, n seconds ± m % apart, also across batches', async () => {
    await make(4)
    expect(used).toEqual(['t-a', 't-b', 't-c', 't-a'])
    expect(waits).toHaveLength(3)
    for (const ms of waits) {
      expect(ms).toBeGreaterThanOrEqual(8000)
      expect(ms).toBeLessThanOrEqual(12000)
    }
    await make(1)
    expect(used[4]).toBe('t-b')
  })

  it('skips accounts that could not make the image for free', async () => {
    core.settings.update({ freeOnly: true })
    paid.add('t-b')
    await make(3)
    expect(used).toEqual(['t-a', 't-c', 't-a'])
    expect(core.queue.list().every((j) => j.status === 'done')).toBe(true)
  })

  it('uses the normal gap and one account when off', async () => {
    core.settings.update({ rotateOn: false })
    await make(2)
    expect(used).toEqual(['t-a', 't-a'])
    expect(waits).toEqual([500])
  })
})
