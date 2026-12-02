import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { createBackup } from '@core/backup'
import { createCore, type Core } from '@core/core'
import { buildApp, KEY_HEADER } from '@core/server'

let core: Core
let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'babu-fonts-'))
  core = createCore({ version: 't', dataDir: dir, picturesDir: dir, cipher: { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() } })
})
afterEach(() => {
  core.close()
  rmSync(dir, { recursive: true, force: true })
})

const call = (method: string, path: string, body?: Uint8Array<ArrayBuffer>, name = ''): Promise<Response> =>
  Promise.resolve(
    buildApp(core, 'k', () => 4101).request(`http://127.0.0.1:4101${path}`, {
      method,
      headers: { host: '127.0.0.1:4101', [KEY_HEADER]: 'k', 'x-file-name': encodeURIComponent(name) },
      ...(body ? { body } : {})
    })
  )
const FONT = new Uint8Array([0, 1, 0, 0, 9, 9, 9, 9])

describe('added fonts', () => {
  it('keeps, lists, serves, backs up and removes font files', async () => {
    expect(await (await call('GET', '/api/fonts')).json()).toEqual([])
    expect(await (await call('POST', '/api/fonts', FONT, '나눔.ttf')).json()).toEqual({ file: '나눔.ttf' })
    const again = (await (await call('POST', '/api/fonts', FONT, '나눔.ttf')).json()) as { file: string }
    expect(again.file).not.toBe('나눔.ttf')
    expect(await (await call('GET', '/api/fonts')).json()).toHaveLength(2)

    const got = await call('GET', `/api/fonts/${encodeURIComponent('나눔.ttf')}`)
    expect([...new Uint8Array(await got.arrayBuffer())]).toEqual([...FONT])
    const zip = await JSZip.loadAsync(await createBackup(core.db, dir, 't'))
    expect(zip.file('fonts/나눔.ttf')).not.toBeNull()

    await call('DELETE', `/api/fonts/${encodeURIComponent('나눔.ttf')}`)
    expect(existsSync(join(dir, 'fonts', '나눔.ttf'))).toBe(false)
    expect(await (await call('GET', '/api/fonts')).json()).toEqual([again.file])
  })

  it('refuses other files and never reaches outside its folder', async () => {
    expect((await call('POST', '/api/fonts', new Uint8Array([1, 2, 3, 4]), 'x.ttf')).status).toBe(400)
    expect((await call('POST', '/api/fonts', FONT, 'x.exe')).status).toBe(400)
    expect(await (await call('POST', '/api/fonts', FONT, '../../evil.ttf')).json()).toEqual({ file: 'evil.ttf' })
    expect((await call('GET', `/api/fonts/${encodeURIComponent('../babuforge.db')}`)).status).toBe(404)
    await call('DELETE', `/api/fonts/${encodeURIComponent('../babuforge.db')}`)
    expect(existsSync(join(dir, 'babuforge.db'))).toBe(true)
  })
})
