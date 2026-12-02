import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createCore, type Core } from '@core/core'
import { NaiHttpError, naiErrorHint } from '@core/nai/client'
import { DEFAULT_PARAMS } from '@shared/nai/params'

let core: Core
let dir: string
let fail: number
let release: (() => void) | null

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'babu-qp-'))
  fail = 0
  release = null
  const out = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#111' } }).png().toBuffer()
  core = createCore({
    version: 't',
    dataDir: dir,
    picturesDir: dir,
    cipher: { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() },
    queue: {
      subscription: async () => null,
      sleep: async () => {},
      generate: async () => {
        if (fail > 0) {
          fail--
          throw new NaiHttpError('이미지 생성 실패 (400)', 400)
        }
        // The first job waits until the test lets it go, so others stay pending.
        if (release === null) await new Promise<void>((r) => (release = r))
        return out
      }
    }
  })
  core.tokens.write('pst-x')
  core.settings.update({ freeOnly: false })
})
afterEach(() => {
  release?.()
  core.close()
  rmSync(dir, { recursive: true, force: true })
})

const settle = async (): Promise<void> => {
  for (let i = 0; i < 300 && core.queue.list().some((j) => ['pending', 'running'].includes(j.status)); i++) await new Promise((r) => setTimeout(r, 10))
}

it('reorders waiting jobs', async () => {
  const q = core.queue
  await q.enqueue({ ...DEFAULT_PARAMS, prompt: 'a' }, 1, { label: 'A' })
  await q.enqueue({ ...DEFAULT_PARAMS, prompt: 'b' }, 1, { label: 'B', source: 'scene' })
  await q.enqueue({ ...DEFAULT_PARAMS, prompt: 'c' }, 1, { label: 'C', source: 'scene' })
  await new Promise((r) => setTimeout(r, 20))
  const c = q.list().find((j) => j.label === 'C')!
  q.move(c.id, -1)
  expect(q.list().map((j) => j.label)).toEqual(['A', 'C', 'B'])
  release!()
  await settle()
})

it('retries what a failed job did not make, and estimates time per image', async () => {
  release = () => {}
  fail = 1
  const job = await core.queue.enqueue({ ...DEFAULT_PARAMS, prompt: 'x' }, 3, { label: 'R' })
  await settle()
  expect(core.queue.list()[0]).toMatchObject({ status: 'failed', done: 0 })
  const again = await core.queue.retry(job.id)
  expect(again.total).toBe(3)
  await settle()
  expect(core.queue.list().find((j) => j.id === again.id)).toMatchObject({ status: 'done', done: 3 })
  expect(core.queue.stats().avgImageMs).not.toBeNull()
  await expect(core.queue.retry(again.id)).rejects.toThrow()
})

it('tells the user what to do about NovelAI errors', () => {
  expect(naiErrorHint(401)).toContain('토큰')
  expect(naiErrorHint(402)).toContain('Anlas')
  expect(naiErrorHint(503)).toContain('자동으로 다시')
})
