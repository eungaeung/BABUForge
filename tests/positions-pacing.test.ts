import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '@core/core'
import { DEFAULT_PARAMS } from '@shared/nai/params'
import { DEFAULT_WORKSPACE, newBlock } from '@shared/workspace'
import { buildPayload } from '@shared/nai/payload'
import { MODEL } from '@shared/nai/models'

let core: Core
let dir: string
let waits: number[]
let onSleep: (() => void) | null

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'babu-pace-'))
  waits = []
  onSleep = null
  const out = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#888' } }).png().toBuffer()
  core = createCore({
    version: 't',
    dataDir: dir,
    picturesDir: dir,
    cipher: { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() },
    queue: {
      subscription: async () => null,
      sleep: async (ms) => {
        waits.push(ms)
        onSleep?.()
      },
      generate: async () => out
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

describe('character positions', () => {
  it('sends centers only when positions are on, snapped to the grid on V4.5', () => {
    const chars = [{ prompt: 'a', negativePrompt: '', enabled: true, center: { x: 0.12, y: 0.88 } }]
    const off = buildPayload({ ...DEFAULT_PARAMS, model: MODEL.v45Full, characters: chars }, 1)
    expect((off.parameters.v4_prompt as { use_coords: boolean }).use_coords).toBe(false)
    const on = buildPayload({ ...DEFAULT_PARAMS, model: MODEL.v45Full, characters: chars, useCoords: true }, 1)
    expect(on.parameters.use_coords).toBe(true)
    expect((on.parameters.characterPrompts as { center: unknown }[])[0]!.center).toEqual({ x: 0.1, y: 0.9 })
    const v5 = buildPayload({ ...DEFAULT_PARAMS, model: MODEL.v5Full, characters: chars, useCoords: true }, 1)
    expect((v5.parameters.characterPrompts as { center: unknown }[])[0]!.center).toEqual({ x: 0.12, y: 0.88 })
  })
})

describe('generation pacing', () => {
  const run = async (count: number): Promise<void> => {
    await core.queue.enqueue({ ...DEFAULT_PARAMS, prompt: 'x' }, count)
    await settle()
  }

  it('takes the longest break that is due instead of the normal gap', async () => {
    core.settings.update({ delayMinMs: 1000, delayMaxMs: 1000, breakShortOn: true, breakShortEvery: 2, breakShortSec: 30 })
    await run(4)
    // Gaps come before images 2, 3 and 4; the break falls after the second image.
    expect(waits).toEqual([1000, 30_000, 1000])
  })

  it('waits at the daily limit and shows it on the job', async () => {
    core.settings.update({ dailyLimitOn: true, dailyLimit: 1 })
    core.db.prepare("INSERT INTO images (path, source, created_at, width, height, favorite) VALUES ('a.png', 'basic', ?, 1, 1, 0)").run(Date.now())
    let seen: string | undefined
    onSleep = () => {
      seen = core.queue.list()[0]?.note
      core.queue.cancel()
    }
    await run(1)
    expect(seen).toContain('하루 최대 1장')
    expect(core.queue.list()[0]!.status).toBe('cancelled')
  })
})
