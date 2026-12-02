import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createCore, type Core } from '@core/core'
import { buildApp, KEY_HEADER } from '@core/server'

let core: Core
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'babu-fs-'))
  core = createCore({ version: 't', dataDir: dir, picturesDir: dir, cipher: { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() } })
})
afterEach(() => {
  core.close()
  rmSync(dir, { recursive: true, force: true })
})

const PORT = 4100
const call = async (method: string, path: string, body?: unknown): Promise<any> => {
  const res = await buildApp(core, 'k', () => PORT).request(`http://127.0.0.1:${PORT}${path}`, {
    method,
    headers: { host: `127.0.0.1:${PORT}`, [KEY_HEADER]: 'k', 'content-type': 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  })
  return res.json()
}

it('counts images in a folder and everything below it', async () => {
  const main = core.defaultMainDir()
  mkdirSync(join(main, '2026-11-28', 'deep.v2'), { recursive: true })
  writeFileSync(join(main, 'a.png'), 'x')
  writeFileSync(join(main, '2026-11-28', 'b.webp'), 'x')
  writeFileSync(join(main, '2026-11-28', 'deep.v2', 'c.jpg'), 'x')
  writeFileSync(join(main, '2026-11-28', 'notes.txt'), 'x')
  const r = await call('GET', `/api/fs/tree?path=${encodeURIComponent(main)}`)
  expect(r.count).toBe(3)
  expect(r.nodes).toEqual([{ name: '2026-11-28', path: join(main, '2026-11-28'), count: 2, hasChildren: true }])
  // Outside the save folders is refused.
  expect((await call('GET', `/api/fs/tree?path=${encodeURIComponent(tmpdir())}`)).error).toBeTruthy()
})

it('shows a save folder that does not exist yet as empty, and can make a folder in it', async () => {
  const main = core.defaultMainDir()
  const list = (p: string) => call('GET', `/api/fs/list?path=${encodeURIComponent(p)}`)
  expect(await list(main)).toEqual({ path: main, parent: null, dirs: [], files: [] })
  // Only the save folders themselves, not anything that is missing.
  expect((await list(join(main, 'missing'))).error).toBeTruthy()
  expect((await list(join(tmpdir(), 'babu-missing'))).error).toBeTruthy()
  expect((await call('POST', '/api/fs/mkdir', { parent: join(main, 'missing'), name: 'a' })).error).toBeTruthy()
  expect(await call('POST', '/api/fs/mkdir', { parent: main, name: '모음' })).toEqual({ path: join(main, '모음') })
  expect((await list(main)).dirs).toEqual([{ name: '모음', path: join(main, '모음') }])
})

it('saves a painted image next to its source with the source metadata', async () => {
  const sharp = (await import('sharp')).default
  const { writePngText } = await import('@core/png-meta')
  const { readImageText } = await import('@core/image-io')
  const main = core.defaultMainDir()
  mkdirSync(main, { recursive: true })
  const src = join(main, 'orig.png')
  writeFileSync(src, writePngText(await sharp({ create: { width: 8, height: 8, channels: 3, background: '#000' } }).png().toBuffer(), { Comment: '{"seed":5}' }))
  const painted = await sharp({ create: { width: 8, height: 8, channels: 4, background: '#f00' } }).png().toBuffer()
  const res = await buildApp(core, 'k', () => PORT).request(`http://127.0.0.1:${PORT}/api/editor/save-image?source=${encodeURIComponent(src)}`, {
    method: 'POST',
    headers: {
      host: `127.0.0.1:${PORT}`,
      [KEY_HEADER]: 'k',
      'x-options': encodeURIComponent(JSON.stringify({ format: 'webp', quality: 90, keepMeta: true }))
    },
    body: painted
  })
  const body = (await res.json()) as { path: string }
  expect(body.path).toBe(join(main, 'orig_edit.webp'))
  const { readFileSync } = await import('node:fs')
  expect((await readImageText(readFileSync(body.path))).Comment).toBe('{"seed":5}')
  expect(core.images.byPath(body.path)?.source).toBe('edited')
})

it('adds Main folders and switches the save target', async () => {
  const extra = join(dir, 'MyShots')
  let roots = await call('POST', '/api/fs/main-folders', { action: 'add', path: extra })
  expect(roots.filter((r: { kind: string }) => r.kind === 'main').map((r: { path: string }) => r.path)).toEqual([core.defaultMainDir(), extra])
  roots = await call('POST', '/api/fs/main-folders', { action: 'target', path: extra })
  expect(core.saveDir('basic')).toBe(extra)
  expect(roots.find((r: { path: string }) => r.path === extra).saveTarget).toBe(true)
  // Removing the target falls back to the built-in folder.
  await call('POST', '/api/fs/main-folders', { action: 'remove', path: extra })
  expect(core.saveDir('basic')).toBe(core.defaultMainDir())
  expect((await call('POST', '/api/fs/main-folders', { action: 'remove', path: core.defaultMainDir() })).error).toBeTruthy()
})

it('makes, renames and moves folders and files, and keeps library records with them', async () => {
  const main = core.defaultMainDir()
  mkdirSync(main, { recursive: true })
  writeFileSync(join(main, 'a.png'), 'x')
  core.db.prepare("INSERT INTO images (path, source, created_at, width, height, favorite) VALUES (?, 'basic', 0, 1, 1, 1)").run(join(main, 'a.png'))
  const made = await call('POST', '/api/fs/mkdir', { parent: main, name: '정리' })
  expect(made.path).toBe(join(main, '정리'))
  expect((await call('POST', '/api/fs/mkdir', { parent: main, name: 'a/b' })).error).toBeTruthy()
  const renamed = await call('POST', '/api/fs/rename', { path: join(main, 'a.png'), name: '고양이' })
  expect(renamed.path).toBe(join(main, '고양이.png'))
  expect(core.images.byPath(join(main, '고양이.png'))?.favorite).toBe(true)
  const move = await call('POST', '/api/fs/move', { paths: [join(main, '고양이.png')], target: join(main, '정리') })
  expect(move.moved).toBe(1)
  expect(core.images.byPath(join(main, '정리', '고양이.png'))).not.toBeNull()
  // 되돌리기 puts it back, then the test moves it again.
  expect((await call('POST', '/api/fs/move-back', { moves: move.moves })).moved).toBe(1)
  expect(core.images.byPath(join(main, '고양이.png'))?.favorite).toBe(true)
  await call('POST', '/api/fs/move', { paths: [join(main, '고양이.png')], target: join(main, '정리') })
  // Delete and undo: the file and its record come back.
  const del = await call('POST', '/api/fs/action', { paths: [join(main, '정리', '고양이.png')], action: 'trash' })
  expect(del.count).toBe(1)
  expect(core.images.byPath(join(main, '정리', '고양이.png'))).toBeNull()
  expect((await call('POST', `/api/undo-trash/${del.undo}`)).restored).toBe(1)
  expect(core.images.byPath(join(main, '정리', '고양이.png'))?.favorite).toBe(true)
  // A moved folder takes its records along.
  await call('POST', '/api/fs/rename', { path: join(main, '정리'), name: '보관' })
  expect(core.images.byPath(join(main, '보관', '고양이.png'))).not.toBeNull()
})

it('leaves scene folders to the scene tree', async () => {
  const scenes = core.sceneRoot()
  mkdirSync(join(scenes, 'p'), { recursive: true })
  writeFileSync(join(scenes, 'p', 's.png'), 'x')
  expect((await call('POST', '/api/fs/rename', { path: join(scenes, 'p', 's.png'), name: 'x' })).error).toContain('씬')
})

it('searches by several terms and excludes "-term"', () => {
  const add = (path: string, prompt: string): void =>
    void core.db.prepare("INSERT INTO images (path, source, created_at, width, height, favorite, params) VALUES (?, 'basic', 0, 1, 1, 0, ?)").run(path, JSON.stringify({ prompt }))
  add('/x/1.png', 'silver hair, smile')
  add('/x/2.png', 'silver hair, smile, nsfw')
  add('/x/3.png', 'black hair, smile')
  expect(core.images.query({ text: 'silver hair, smile, -nsfw' }).items.map((i) => i.path)).toEqual(['/x/1.png'])
})
