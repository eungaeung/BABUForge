import { parsePicks, stripPicks } from '@shared/fragments'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { currentWord, shortCount } from '@shared/prompt-suggest'
import { parseTagCsv, promptForm, TagIndex } from '@core/tags'
import { TokenCounter } from '@core/token-counter'
import { createCore, type Core } from '@core/core'
import { buildApp, KEY_HEADER } from '@core/server'
import { DEFAULT_WORKSPACE, type Workspace } from '@shared/workspace'

const RESOURCES = join(process.cwd(), 'resources')

describe('currentWord', () => {
  const at = (text: string): ReturnType<typeof currentWord> => currentWord(text, text.length)

  it('finds the tag being typed after a separator', () => {
    expect(at('silver hair, 1gi')).toEqual({ kind: 'tag', start: 13, query: '1gi' })
    expect(at('blue')).toEqual({ kind: 'tag', start: 0, query: 'blue' })
    expect(at('a,\nlong ha')).toEqual({ kind: 'tag', start: 3, query: 'long ha' })
  })

  it('skips weight syntax and braces', () => {
    expect(at('1.2::silver ha')).toMatchObject({ kind: 'tag', query: 'silver ha' })
    expect(at('a, -1::flat co')).toMatchObject({ kind: 'tag', query: 'flat co' })
    expect(at('{{best qua')).toMatchObject({ kind: 'tag', query: 'best qua' })
    expect(at('[[artist:wl')).toMatchObject({ kind: 'tag', query: 'artist:wl' })
    expect(at('1.2::a b::')).toBeNull()
    expect(at('a, 1.5')).toBeNull()
  })

  it('switches to fragment names inside an open <', () => {
    expect(at('1girl, <ha')).toEqual({ kind: 'fragment', start: 8, query: 'ha' })
    expect(at('<*hai')).toEqual({ kind: 'fragment', start: 2, query: 'hai' })
    expect(at('<')).toEqual({ kind: 'fragment', start: 1, query: '' })
    expect(at('<a|b')).toBeNull()
    expect(at('<hair>, sm')).toMatchObject({ kind: 'tag', query: 'sm' })
  })

  it('ignores comment lines', () => {
    expect(at('# note')).toBeNull()
  })

  it('formats counts', () => {
    expect(shortCount(8_300_000)).toBe('8.3M')
    expect(shortCount(12_345)).toBe('12.3k')
    expect(shortCount(950)).toBe('950')
  })
})

describe('tag index', () => {
  const csv = [
    '1girl,0,6008644,"1girls,sole_female"',
    'long_hair,0,4350743,"/lh,longhair"',
    '^_^,0,9000,',
    'hatsune_miku,4,100000,"miku"',
    'blue_hair,0,500000,',
    'light_blue_hair,0,20000,'
  ].join('\n')
  const index = new TagIndex(() => csv)

  it('parses the CSV and writes tags in prompt form', () => {
    expect(parseTagCsv(csv)).toHaveLength(6)
    expect(promptForm('long_hair')).toBe('long hair')
    expect(promptForm('^_^')).toBe('^_^')
  })

  it('suggests prefix matches by popularity, then aliases, then substrings', () => {
    expect(index.suggest('1gi')[0]).toEqual({ tag: '1girl', category: 0, count: 6008644 })
    expect(index.suggest('long h').map((s) => s.tag)).toEqual(['long hair'])
    expect(index.suggest('miku')[0]).toEqual({ tag: 'hatsune miku', category: 4, count: 100000, alias: 'miku' })
    expect(index.suggest('blue').map((s) => s.tag)).toEqual(['blue hair', 'light blue hair'])
    expect(index.suggest('  ')).toEqual([])
  })

  it('loads the bundled Danbooru list', () => {
    const real = TagIndex.fromResources(RESOURCES)
    expect(real.suggest('1gi')[0]?.tag).toBe('1girl')
    expect(real.suggest('grey h')[0]?.tag).toBe('grey hair')
    // "gray_hair" is an alias of grey_hair.
    expect(real.suggest('gray h').find((s) => s.tag === 'grey hair')?.alias).toBe('gray hair')
  })
})

describe('token counting', () => {
  const counter = new TokenCounter(RESOURCES)

  it('counts with the bundled tokenizers without special tokens', () => {
    const [qwen] = counter.count('qwen', ['silver hair, 1girl, very aesthetic, masterpiece, no text'])
    const [t5] = counter.count('t5', ['silver hair, 1girl, very aesthetic, masterpiece, no text'])
    expect(qwen).toBe(14)
    expect(t5).toBe(13)
    expect(counter.count('t5', ['', '  '])).toEqual([0, 0])
  })

  describe('route', () => {
    let core: Core
    let dir: string
    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), 'babu-tok-'))
      core = createCore({ version: 't', dataDir: dir, picturesDir: dir, resourcesDir: RESOURCES, cipher: { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() } })
    })
    afterAll(() => {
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
    const ws = (text: string, model: string, quality = true): Workspace => ({
      ...structuredClone(DEFAULT_WORKSPACE),
      blocks: [{ id: 'a', name: '', text, enabled: true, collapsed: false }],
      negativePrompt: '',
      params: { ...DEFAULT_WORKSPACE.params, model, qualityToggle: quality }
    })

    it('counts the prompt as sent, with quality tags, fragments and scene lines', async () => {
      core.fragments.create({ folderId: null, name: 'hair', content: 'silver hair\nblue hair' })
      const plain = await call('POST', '/api/prompt/count', { workspace: ws('silver hair, 1girl', 'nai-diffusion-5-full', false) })
      expect(plain).toMatchObject({ tokenizer: 'qwen', limit: 1471, characters: [] })
      const withQuality = await call('POST', '/api/prompt/count', { workspace: ws('silver hair, 1girl', 'nai-diffusion-5-full') })
      expect(withQuality.base).toBeGreaterThan(plain.base)
      const viaFragment = await call('POST', '/api/prompt/count', { workspace: ws('<hair>, 1girl', 'nai-diffusion-5-full', false) })
      expect(viaFragment.base).toBe(plain.base)
      // 최종 프롬프트: the random pick is marked and can be switched; the count ignores the marks.
      const marked = await call('POST', '/api/prompt/count', { workspace: ws('<hair>, 1girl', 'nai-diffusion-5-full', false), mark: true, picks: { 0: 1 } })
      expect(stripPicks(marked.texts.base)).toContain('blue hair, 1girl')
      expect(parsePicks(marked.texts.base)[0]).toMatchObject({ occurrence: 0, count: 2, index: 1 })
      expect(marked.base).toBe((await call('POST', '/api/prompt/count', { workspace: ws('blue hair, 1girl', 'nai-diffusion-5-full', false) })).base)
      const scene = await call('POST', '/api/prompt/count', {
        workspace: ws('1girl', 'nai-diffusion-4-5-full', false),
        scene: { prompt: 'classroom', negativePrompt: '', ownCharactersOn: true, ownCharacters: [{ prompt: 'boy, black hair', negativePrompt: '', enabled: true }] }
      })
      expect(scene).toMatchObject({ tokenizer: 't5', limit: 512 })
      expect(scene.characters).toHaveLength(1)
      expect(scene.total).toBe(scene.base + scene.characters[0])
    })

    it('suggests tags and fragment names', async () => {
      expect((await call('GET', '/api/prompt/suggest-tags?q=1gi'))[0].tag).toBe('1girl')
      expect(await call('GET', '/api/prompt/suggest-fragments?q=ha')).toEqual([{ name: 'hair', preview: 'silver hair', lines: 2 }])
    })
  })
})
