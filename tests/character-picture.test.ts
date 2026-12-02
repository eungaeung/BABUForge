import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '@core/core'
import { buildApp, KEY_HEADER } from '@core/server'

let core: Core
let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'babu-charpic-'))
  core = createCore({ version: 't', dataDir: dir, picturesDir: dir, cipher: { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() } })
})
afterEach(() => {
  core.close()
  rmSync(dir, { recursive: true, force: true })
})

const call = async (method: string, path: string, body?: Uint8Array | string, type = 'application/json'): Promise<Response> =>
  buildApp(core, 'k', () => 4101).request(`http://127.0.0.1:4101${path}`, {
    method,
    headers: { host: '127.0.0.1:4101', [KEY_HEADER]: 'k', 'content-type': type },
    ...(body !== undefined ? { body } : {})
  })

describe('character pictures', () => {
  it('stores a small copy, shows it in the tree and removes it with the card', async () => {
    const card = core.characters.create({ folderId: null, name: 'A', prompt: '', negativePrompt: '' })
    const big = await sharp({ create: { width: 1600, height: 900, channels: 3, background: '#0a0' } }).png().toBuffer()
    expect((await call('POST', `/api/characters/${card.id}/image`, new Uint8Array(big), 'application/octet-stream')).status).toBe(200)
    const path = core.characters.imagePath(card.id)!
    expect(existsSync(path)).toBe(true)
    const meta = await sharp(readFileSync(path)).metadata()
    expect(Math.max(meta.width!, meta.height!)).toBe(512)

    const tree = (await (await call('GET', '/api/tree/character')).json()) as { items: { id: number; thumb?: string }[] }
    const token = tree.items.find((i) => i.id === card.id)?.thumb
    expect(token).toBeTruthy()
    expect((await call('GET', `/api/characters/${card.id}/thumb?w=64`)).status).toBe(200)

    // A new picture replaces the old file; the token changes so thumbnails refresh.
    await core.characters.setImage(card.id, big)
    expect(existsSync(path)).toBe(false)
    expect(core.characters.imageTokens().get(card.id)).not.toBe(token)

    const second = core.characters.imagePath(card.id)!
    core.characters.remove(card.id)
    expect(existsSync(second)).toBe(false)
  })

  it('takes out a picture and rejects files that are not images', async () => {
    const card = core.characters.create({ folderId: null, name: 'B', prompt: '', negativePrompt: '' })
    expect((await call('POST', `/api/characters/${card.id}/image`, new Uint8Array([1, 2, 3]), 'application/octet-stream')).status).toBe(400)
    await core.characters.setImage(card.id, await sharp({ create: { width: 64, height: 64, channels: 3, background: '#000' } }).png().toBuffer())
    const path = core.characters.imagePath(card.id)!
    expect((await call('DELETE', `/api/characters/${card.id}/image`)).status).toBe(200)
    expect(core.characters.imagePath(card.id)).toBeNull()
    expect(existsSync(path)).toBe(false)
  })

  it('counts fragment lines in the tree', async () => {
    core.fragments.create({ folderId: null, name: 'hair', content: 'red hair\n# note\n\nblue hair' })
    const tree = (await (await call('GET', '/api/tree/fragment')).json()) as { items: { name: string; lines?: number }[] }
    expect(tree.items.find((i) => i.name === 'hair')?.lines).toBe(2)
  })
})
