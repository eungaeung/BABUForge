import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '@core/core'
import { snapshotWorkspace } from '@core/workspace'
import type { Cipher } from '@core/secrets'
import { DEFAULT_WORKSPACE, joinBlocks, newBlock, sanitizeWorkspace, type Workspace } from '@shared/workspace'
import { resolveFragments } from '@shared/fragments'
import { highlight, weightColor } from '@shared/prompt-highlight'

const cipher: Cipher = { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() }
let core: Core
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'babu-ws-'))
  core = createCore({ version: 't', dataDir: dir, picturesDir: dir, cipher })
})
afterEach(() => {
  core.close()
  rmSync(dir, { recursive: true, force: true })
})

const ws = (patch: Partial<Workspace>): Workspace => ({ ...structuredClone(DEFAULT_WORKSPACE), ...patch })

describe('prompt blocks', () => {
  it('joins enabled blocks with ", " and trims stray commas', () => {
    const blocks = [newBlock('작가', 'artist:a,'), newBlock('퀄리티', ' , best quality'), { ...newBlock('off', 'x'), enabled: false }, newBlock('메인', '1girl')]
    expect(joinBlocks(blocks)).toBe('artist:a, best quality, 1girl')
  })

  it('removes comments per block so a trailing # line cannot eat the next block', () => {
    expect(joinBlocks([newBlock('a', 'tag1\n# note'), newBlock('b', 'tag2')])).toBe('tag1, tag2')
  })

  it('sanitizes stored data', () => {
    const s = sanitizeWorkspace({ blocks: [{ id: 'x', text: 1 }, { id: 'x', name: 'dup' }], characterIds: [3, 3, 'a', 4], params: { steps: 999 } })
    expect(s.blocks.map((b) => b.id)[0]).toBe('x')
    expect(s.blocks[1]!.id).not.toBe('x')
    expect(s.characterIds).toEqual([3, 4])
    expect(s.params.steps).toBe(50)
    expect(sanitizeWorkspace(null).blocks).toHaveLength(1)
  })
})

describe('fragments', () => {
  const src = (contents: Record<string, string>, random = () => 0) => {
    const counters = new Map<string, number>()
    return {
      contents: new Map(Object.entries(contents)),
      nextIndex: (n: string) => {
        const v = counters.get(n) ?? 0
        counters.set(n, v + 1)
        return v
      },
      random
    }
  }

  it('fixed, random, sequential, inline and nested', () => {
    const s = src({ hair: 'red hair\n# comment\nblue hair', fixed: 'solo', nest: '<fixed>, <a|b>' }, () => 0.99)
    expect(resolveFragments('<fixed>', s).text).toBe('solo')
    expect(resolveFragments('<hair>', s).text).toBe('blue hair')
    expect(resolveFragments('<*hair>, <*hair>, <*hair>', s).text).toBe('red hair, blue hair, red hair')
    expect(resolveFragments('<x | y>', s).text).toBe('y')
    expect(resolveFragments('<nest>', s).text).toBe('solo, b')
  })

  it('reports unknown names and leaves them as written', () => {
    const r = resolveFragments('a, <nope>, >_<', src({}))
    expect(r.text).toBe('a, <nope>, >_<')
    expect(r.missing).toEqual(['nope'])
  })

  it('stops at a self-referencing fragment', () => {
    expect(resolveFragments('<loop>', src({ loop: '<loop>' })).text).toBe('<loop>')
  })
})

describe('workspace snapshot', () => {
  it('copies character texts now and resolves fragments per image', () => {
    const c = core.characters.create({ folderId: null, name: 'A', prompt: 'girl, <hair>', negativePrompt: '' })
    core.fragments.create({ folderId: null, name: 'hair', content: 'one\ntwo' })
    const job = snapshotWorkspace(
      ws({ blocks: [newBlock('m', '<*hair>')], characterIds: [c.id] }),
      core.characters,
      core.fragments
    )
    core.characters.update(c.id, { prompt: 'changed' })
    const a = job.make()
    const b = job.make()
    expect([a.prompt, b.prompt]).toEqual(['one', 'two'])
    expect(a.characters[0]!.prompt).toMatch(/^girl, (one|two)$/)
    expect(job.base.prompt).toBe('<*hair>')
  })

  it('refuses unknown fragments before queueing', () => {
    expect(() => snapshotWorkspace(ws({ blocks: [newBlock('m', '<ghost>')] }), core.characters, core.fragments)).toThrow(
      '<ghost>'
    )
  })

  it('round-trips through the repo', () => {
    const saved = core.workspaces.put('main', ws({ negativePrompt: 'bad', characterIds: [1] }))
    expect(core.workspaces.get('main')).toEqual(saved)
    expect(core.workspaces.get('other').negativePrompt).toBe('')
  })
})

describe('highlight', () => {
  const kinds = (t: string) => highlight(t).map((s) => [s.kind, s.text, 'weight' in s ? Math.round(s.weight * 1000) / 1000 : null])

  it('marks comments, fragments and numeric weights', () => {
    expect(kinds('# hi\na, <hair>, 1.5::big::, -1::flat::')).toEqual([
      ['comment', '# hi\n', null],
      ['plain', 'a, ', null],
      ['fragment', '<hair>', null],
      ['plain', ', ', null],
      ['syntax', '1.5::', 1.5],
      ['weighted', 'big', 1.5],
      ['syntax', '::', 1.5],
      ['plain', ', ', null],
      ['syntax', '-1::', -1],
      ['weighted', 'flat', -1],
      ['syntax', '::', -1],
    ])
  })

  it('multiplies braces by 1.05 per level', () => {
    const w = highlight('{{a}} [b]').filter((s) => s.kind === 'weighted')
    expect(w.map((s) => s.text)).toEqual(['a', 'b'])
    expect((w[0] as { weight: number }).weight).toBeCloseTo(1.1025)
    expect((w[1] as { weight: number }).weight).toBeCloseTo(1 / 1.05)
  })

  it('maps weights to blue / purple / red and clamps', () => {
    expect(weightColor(-2)).toBe('rgb(59, 130, 246)')
    expect(weightColor(0)).toBe('rgb(168, 85, 247)')
    expect(weightColor(2)).toBe('rgb(239, 68, 68)')
    expect(weightColor(9)).toBe(weightColor(2))
  })
})

describe('queue priority', () => {
  it('lets a Main job cut in between scene images', async () => {
    const order: string[] = []
    const dir2 = mkdtempSync(join(tmpdir(), 'babu-prio-'))
    const c2 = createCore({
      version: 't',
      dataDir: dir2,
      picturesDir: dir2,
      cipher,
      queue: {
        subscription: async () => ({ tier: 'opus', expired: false, anlas: 0 }),
        sleep: async () => {},
        generate: async (_t, payload) => {
          order.push(payload.input)
          await new Promise((r) => setTimeout(r, 5))
          return new Uint8Array([0x89, 0x50])
        }
      }
    })
    try {
      c2.tokens.write('pst-x')
      const base = { ...DEFAULT_WORKSPACE.params, model: 'nai-diffusion-4-5-full', prompt: '', negativePrompt: '', characters: [], qualityToggle: false }
      await c2.queue.enqueue({ ...base, prompt: 'scene' }, 3, { source: 'scene' })
      await new Promise((r) => setTimeout(r, 2))
      await c2.queue.enqueue({ ...base, prompt: 'main' }, 1, { source: 'basic' })
      for (let i = 0; i < 100 && c2.queue.list().some((j) => j.status !== 'done'); i++) await new Promise((r) => setTimeout(r, 5))
      expect(order).toEqual(['scene', 'main', 'scene', 'scene'])
    } finally {
      c2.close()
      rmSync(dir2, { recursive: true, force: true })
    }
  })
})
