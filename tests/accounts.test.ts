import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createCore, type Core } from '@core/core'
import type { Subscription } from '@shared/nai/cost'
import { DEFAULT_PARAMS } from '@shared/nai/params'
import { MODEL } from '@shared/nai/models'

const cipher = { available: () => true, encrypt: (s: string) => Buffer.from(s), decrypt: (b: Buffer) => b.toString() }
const opus = (percent: number): Subscription => ({ tier: 'opus', expired: false, anlas: 100, usage: { percent, purchasedPercent: 0, isNegative: false, timeUntilNextPercent: 60 } })

let core: Core
let dir: string
let gauge: Record<string, number>
let switched: number

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'babu-acc-'))
  gauge = {}
  switched = 0
  const out = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#000' } }).png().toBuffer()
  core = createCore({
    version: 't',
    dataDir: dir,
    picturesDir: dir,
    cipher,
    queue: {
      // The gauge of whichever account is in use.
      subscription: async () => opus(gauge[core.tokens.activeId()] ?? 0),
      sleep: async () => {},
      generate: async () => out,
      switchAccount: async () => {
        const next = core.tokens.list().find((a) => (gauge[a.id] ?? 0) > 0 && a.id !== core.tokens.activeId())
        if (!next) return false
        core.tokens.activate(next.id)
        switched++
        return true
      }
    }
  })
})
afterEach(() => {
  core.close()
  rmSync(dir, { recursive: true, force: true })
})

it('keeps the first token where the single-account version stored it', () => {
  core.tokens.write('pst-old')
  expect(existsSync(join(dir, 'nai-token.bin'))).toBe(true)
  expect(core.account().accounts).toMatchObject([{ id: 'main', label: '계정 1', active: true, tokenStatus: 'ok', tokenHint: '-old' }])
})

it('adds, switches, renames and removes accounts', () => {
  const a = core.tokens.add('본계정', 'pst-aaaa')
  expect(a.id).toBe('main')
  const b = core.tokens.add('부계정', 'pst-bbbb')
  expect(core.tokens.activeId()).toBe(b.id)
  expect(core.account().tokenHint).toBe('bbbb')
  core.tokens.activate(a.id)
  core.tokens.rename(a.id, '메인')
  expect(core.account().accounts!.map((x) => [x.label, x.active])).toEqual([
    ['메인', true],
    ['부계정', false]
  ])
  core.tokens.remove(a.id)
  expect(core.tokens.activeId()).toBe(b.id)
  expect(core.account().tokenHint).toBe('bbbb')
})

it('moves to an account with V5 gauge left instead of refusing', async () => {
  const a = core.tokens.add('A', 'pst-a')
  const b = core.tokens.add('B', 'pst-b')
  core.tokens.activate(a.id)
  gauge = { [a.id]: 0, [b.id]: 40 }
  core.settings.update({ freeOnly: true })
  await core.queue.enqueue({ ...DEFAULT_PARAMS, model: MODEL.v5Full, width: 832, height: 1216, steps: 23, prompt: 'x' }, 1)
  expect(switched).toBe(1)
  expect(core.tokens.activeId()).toBe(b.id)
})

it('still refuses when no account has gauge left', async () => {
  core.tokens.add('A', 'pst-a')
  core.settings.update({ freeOnly: true })
  await expect(core.queue.enqueue({ ...DEFAULT_PARAMS, model: MODEL.v5Full, prompt: 'x' }, 1)).rejects.toThrow('무료 범위가 아니라')
})
