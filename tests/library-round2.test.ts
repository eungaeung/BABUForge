import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '@core/core'
import { requestHash } from '@core/request-hash'
import { buildApp, KEY_HEADER } from '@core/server'
import type { CoreEvent } from '@shared/api'
import { DEFAULT_IMAGE_MENU, sanitizeImageMenu, visibleImageMenu, type ImageMenuEntry } from '@shared/image-menu'
import type { NaiPayload } from '@shared/nai/payload'
import { DEFAULT_PARAMS, type GenerationParams } from '@shared/nai/params'
import { changelogSection, hasReleaseNotes, joinReleaseNotes } from '@shared/release-notes'
import { sanitizeSettings } from '@shared/settings'
import { layoutRows, rowsBetween } from '@shared/virtual-rows'
import { DEFAULT_WORKSPACE, newBlock } from '@shared/workspace'

let core: Core
let dir: string
let sent: NaiPayload[]
let waits: number[]
let notices: string[]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'babu-lib2-'))
  sent = []
  waits = []
  notices = []
  core = createCore({
    version: 't',
    dataDir: dir,
    picturesDir: dir,
    cipher: { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() },
    queue: {
      subscription: async () => ({ tier: 'opus', expired: false, anlas: 999, usage: { percent: 50, purchasedPercent: 0, isNegative: false, timeUntilNextPercent: 60 } }),
      sleep: async (ms) => void waits.push(ms),
      generate: async (_t, p) => {
        sent.push(p)
        return sharp({ create: { width: 64, height: 64, channels: 3, background: '#888' } }).png().toBuffer()
      }
    }
  })
  core.tokens.write('pst-x')
  core.settings.update({ delayMinMs: 100, delayMaxMs: 100 })
  core.events.subscribe((e: CoreEvent) => {
    if (e.type === 'notice') notices.push(e.message)
  })
})
afterEach(() => {
  core.close()
  rmSync(dir, { recursive: true, force: true })
})

const call = async (method: string, path: string, body?: unknown): Promise<any> => {
  const res = await buildApp(core, 'k', () => 4101).request(`http://127.0.0.1:4101${path}`, {
    method,
    headers: { host: '127.0.0.1:4101', [KEY_HEADER]: 'k', 'content-type': 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  })
  return res.json()
}

describe('the same request twice', () => {
  const make = async (patch: Partial<GenerationParams>, count = 1) => {
    const job = await core.queue.enqueue({ ...DEFAULT_PARAMS, prompt: '1girl', width: 832, height: 1216, ...patch }, count, { label: '메인' })
    for (let i = 0; i < 400 && core.queue.list().some((j) => ['pending', 'running'].includes(j.status)); i++) await new Promise((r) => setTimeout(r, 5))
    return core.queue.list().find((j) => j.id === job.id)!
  }
  const seeds = (): unknown[] => sent.map((p) => p.parameters.seed)

  it('is not sent, and the job says which image there already is', async () => {
    await make({ seed: 5 })
    const again = await make({ seed: 5 })
    expect(sent).toHaveLength(1)
    expect(again).toMatchObject({ status: 'failed', done: 0 })
    expect(again.error).toContain(core.images.list('basic')[0]!.path.split(/[\\/]/).pop()!)
    // Anything that changes the picture makes it another request; random seeds always do.
    await make({ seed: 5, cfgScale: 4 })
    await make({ seed: null })
    await make({ seed: null })
    expect(sent).toHaveLength(4)
  })

  it('makes the rest of a batch, with each seed once and no extra waits', async () => {
    await make({ seed: 11 })
    waits.length = 0
    const job = await make({ seed: 10 }, 4)
    expect(seeds()).toEqual([11, 10, 12, 13])
    expect(job).toMatchObject({ status: 'done', done: 3, total: 3 })
    expect(notices.filter((n) => n.includes('1장은 만들지 않았습니다'))).toHaveLength(1)
    // After 10 a wait, then 11 is skipped and 12 follows at once; before 13 a wait again.
    expect(waits).toHaveLength(2)
    expect(await make({ seed: 10 }, 4)).toMatchObject({ status: 'failed', done: 0 })
    expect(sent).toHaveLength(4)
  })

  it('is made again when it is allowed, or when the image is gone', async () => {
    await make({ seed: 5 })
    core.settings.update({ blockDuplicates: false })
    await make({ seed: 5 })
    expect(sent).toHaveLength(2)
    core.settings.update({ blockDuplicates: true })
    const [a, b] = core.images.list('basic')
    rmSync(a!.path)
    expect((await make({ seed: 5 })).status).toBe('failed')
    rmSync(b!.path)
    expect((await make({ seed: 5 })).status).toBe('done')
  })

  it('is remembered when a deleted image comes back', async () => {
    await make({ seed: 5 })
    const { batch } = await core.undo.hold([core.images.list('basic')[0]!.path])
    expect(core.images.list('basic')).toHaveLength(0)
    await call('POST', `/api/undo-trash/${batch}`)
    expect(core.images.list('basic')).toHaveLength(1)
    expect((await make({ seed: 5 })).status).toBe('failed')
  })

  it('looks at what decides the picture only', () => {
    const p = (parameters: Record<string, unknown>): NaiPayload => ({ input: 'x', model: 'm', action: 'infill', parameters: { seed: 1, ...parameters } })
    const base = requestHash(p({}))
    expect(requestHash(p({ stream: 'msgpack', image_format: 'png' }))).toBe(base)
    expect(requestHash(p({ image: 'abc' }))).not.toBe(base)
    const src = { path: 'a.png', strength: 1, noise: 0, maskPath: 'm.png' }
    const at = (x: number): string => requestHash(p({}), { ...src, region: { x, y: 0, w: 64, h: 64 } })
    expect(requestHash(p({}), src)).toBe(base)
    expect(at(0)).not.toBe(at(8))
  })
})

describe('library search', () => {
  it('finds images by shape', async () => {
    const add = (name: string, width: number, height: number): void => {
      core.images.insert({ path: join(dir, name), source: 'basic', createdAt: 1, model: null, seed: null, width, height, params: null })
    }
    add('tall', 832, 1216)
    add('wide', 1216, 832)
    add('square', 1024, 1024)
    const find = async (shape: string): Promise<string[]> => ((await call('GET', `/api/library?shape=${shape}`)).items as { path: string }[]).map((i) => i.path.split(/[\\/]/).pop()!)
    expect([await find('portrait'), await find('landscape'), await find('square')]).toEqual([['tall'], ['wide'], ['square']])
  })

  it('finds images by any or all of the chosen characters', async () => {
    const card = (name: string, prompt: string): number => core.characters.create({ folderId: null, name, prompt, negativePrompt: '' }).id
    const asher = card('애셔', 'girl, silver hair')
    const asher2 = card('애셔', 'girl, silver hair, armor') // another card with the same name
    const mir = card('미르', 'boy')
    const empty = card('빈 카드', '')
    const add = (name: string, characters: object[] | null): void => {
      core.images.insert({ path: join(dir, name), source: 'basic', createdAt: 1, model: null, seed: null, width: 1, height: 1, params: characters && ({ prompt: 'x', characters } as never) })
    }
    add('by-id', [{ cardId: asher, name: 'renamed since', prompt: 'edited since' }])
    add('by-id-2', [{ cardId: asher2, name: '애셔', prompt: 'girl, silver hair' }]) // the id decides, not name or prompt
    add('by-name', [{ name: '미르', prompt: 'edited since' }])
    add('by-prompt', [{ prompt: ' girl, silver hair,\n' }, { prompt: 'boy' }])
    add('blank', [{ prompt: '' }])
    add('none', null)

    const find = async (ids: number[], all = false): Promise<string[]> =>
      ((await call('GET', `/api/library?characters=${ids.join(',')}${all ? '&charactersAll=1' : ''}`)).items as { path: string }[]).map((i) => i.path.split(/[\\/]/).pop()!).sort()
    expect(await find([asher])).toEqual(['by-id', 'by-prompt'])
    expect(await find([asher2])).toEqual(['by-id-2'])
    expect(await find([asher, mir])).toEqual(['by-id', 'by-name', 'by-prompt'])
    expect(await find([asher, mir], true)).toEqual(['by-prompt'])
    expect(await find([empty])).toEqual([])
    expect(await find([9999])).toEqual([])
    expect(await find([])).toHaveLength(6)

    // New images keep their cards; NovelAI does not get to see them.
    await call('POST', '/api/generate', { workspace: { ...DEFAULT_WORKSPACE, blocks: [newBlock('m', '1girl')], characterIds: [mir] }, key: 'main', count: 1 })
    for (let i = 0; i < 400 && core.queue.list().some((j) => ['pending', 'running'].includes(j.status)); i++) await new Promise((r) => setTimeout(r, 5))
    expect(core.images.list('basic')[0]!.params!.characters[0]).toMatchObject({ cardId: mir, name: '미르' })
    expect(JSON.stringify(sent.at(-1))).not.toMatch(/미르|cardId/)
  })

  it('copies and saves files by path, also ones the library has no record of', async () => {
    const copied: Uint8Array[] = []
    const saved: string[] = []
    core.desktop = { copyImage: async (d: Uint8Array) => void copied.push(d), saveImageAs: async (p: string) => (saved.push(p), true) } as unknown as NonNullable<Core['desktop']>
    core.settings.update({ basicSaveDir: dir, exportKeepMeta: true })
    const path = join(dir, 'loose.webp')
    writeFileSync(path, await sharp({ create: { width: 8, height: 8, channels: 3, background: '#0a0' } }).webp().toBuffer())
    expect(await call('POST', '/api/fs/action', { paths: [path], action: 'copy' })).toEqual({ count: 1 })
    expect((await sharp(Buffer.from(copied[0]!)).metadata()).format).toBe('png')
    expect(await call('POST', '/api/fs/action', { paths: [path], action: 'save-as' })).toEqual({ count: 1 })
    expect(saved).toEqual([path])
    expect((await call('POST', '/api/fs/action', { paths: ['C:\\Windows\\win.ini'], action: 'copy' })).error).toBeTruthy()
    expect(copied).toHaveLength(1)
  })
})

describe('image menu setting', () => {
  it('keeps order and visibility, drops unknown entries and adds new ones in their place', () => {
    const stored = DEFAULT_IMAGE_MENU.filter((e) => e.id !== 'copy' && e.id !== 'trash').reverse()
    const out = sanitizeImageMenu([...stored, { id: 'nonsense', on: true }, { id: 'vibe', on: false }])
    expect(out).toHaveLength(DEFAULT_IMAGE_MENU.length)
    expect(new Set(out.map((e) => e.id)).size).toBe(out.length)
    expect(out.find((e) => e.id === 'vibe')!.on).toBe(true) // the first of two counts
    const ids = out.map((e) => e.id)
    expect(ids.indexOf('copy')).toBe(ids.indexOf('editor') + 1)
    expect(sanitizeImageMenu('x')).toEqual(DEFAULT_IMAGE_MENU)
    const partial = sanitizeSettings({ imageMenu: [{ id: 'trash', on: false }] }).imageMenu
    expect(partial.map((e) => e.id)).toEqual(DEFAULT_IMAGE_MENU.map((e) => e.id))
    expect(partial.filter((e) => !e.on).map((e) => e.id)).toEqual(['trash', 'sep4', 'sep5'])
  })

  it('shows what a screen has, without separators that divide nothing', () => {
    const inMain = visibleImageMenu(DEFAULT_IMAGE_MENU, (id) => !['presetInpaint', 'presetI2I', 'rename', 'move'].includes(id))
    expect(inMain).toEqual(['inpaint', 'i2i', 'reference', 'vibe', 'sep2', 'metadata', 'editor', 'copy', 'saveAs', 'reveal', 'sep3', 'favorite', 'trash'])
    const entries: ImageMenuEntry[] = [
      { id: 'sep1', on: true },
      { id: 'copy', on: true },
      { id: 'sep2', on: true },
      { id: 'vibe', on: false },
      { id: 'sep3', on: true },
      { id: 'trash', on: true },
      { id: 'sep4', on: true }
    ]
    expect(visibleImageMenu(entries, () => true)).toEqual(['copy', 'sep3', 'trash'])
    expect(visibleImageMenu(entries, () => false)).toEqual([])
  })
})

describe('rows of a large folder', () => {
  it('are as tall as their tallest picture, and only those in view are picked', () => {
    // 3 columns of 100 px with gaps of 10.
    const layout = layoutRows([1, 0.5, 2, 1, 1, 1, 0.5], 3, 320, 10)
    expect(layout).toEqual({ tops: [0, 210, 320], heights: [200, 100, 200], total: 520 })
    expect(rowsBetween(layout, 0, 100)).toEqual([0, 1])
    expect(rowsBetween(layout, 205, 300)).toEqual([1, 2])
    expect(rowsBetween(layout, 150, 400)).toEqual([0, 3])
    expect(rowsBetween(layout, 600, 900)).toEqual([3, 3])
    expect(layoutRows([], 3, 320, 10)).toEqual({ tops: [], heights: [], total: 0 })
    // A size that is not known counts as square instead of breaking the layout.
    expect(layoutRows([0, NaN], 1, 100, 0).heights).toEqual([100, 100])
  })
})

describe('release notes', () => {
  it('come from the version section of the changelog', () => {
    const log = '# 기록\r\n\r\n## 다음 버전\n- soon\n\n## 0.3.0\n\n### 생성\n- one\n- two\n\n## 0.2.1\n\n## 0.2.0\n- old\n'
    expect(changelogSection(log, '0.3.0')).toBe('### 생성\n- one\n- two')
    expect(changelogSection(log, '0.2.1')).toBeNull()
    expect(changelogSection(log, '0.3')).toBeNull()
    expect(changelogSection(log, '0.2.0')).toBe('- old')
    const real = readFileSync(join(process.cwd(), 'CHANGELOG.md'), 'utf8')
    expect(changelogSection(real, '다음 버전') ?? changelogSection(real, JSON.parse(readFileSync('package.json', 'utf8')).version)).toBeTruthy()
  })

  it('cover every skipped version, and empty ones do not count', () => {
    expect(joinReleaseNotes('<p>hi</p>')).toBe('<p>hi</p>')
    expect(joinReleaseNotes([{ version: '0.4.0', note: '<p>four</p>' }, { version: '0.3.0', note: '<p>three</p>' }, { version: '0.2.1', note: '<p>BABUForge 0.2.1</p>' }])).toBe(
      '<h2>0.4.0</h2><p>four</p><h2>0.3.0</h2><p>three</p>'
    )
    expect(joinReleaseNotes([{ version: '0.2.1', note: null }])).toBeUndefined()
    expect(joinReleaseNotes(null)).toBeUndefined()
    expect([hasReleaseNotes('<p>BABUForge 0.2.1</p>\n'), hasReleaseNotes(''), hasReleaseNotes(undefined), hasReleaseNotes('<ul><li>new</li></ul>')]).toEqual([false, false, false, true])
  })
})
