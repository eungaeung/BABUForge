import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '@core/core'
import { buildApp, KEY_HEADER } from '@core/server'
import { SCHEMA_VERSION } from '@core/db'
import type { Cipher } from '@core/secrets'
import { DEFAULT_SETTINGS, sanitizeSettings } from '@shared/settings'

/** Reversible stand-in for safeStorage. Not encryption. */
const fakeCipher = (available = true): Cipher => ({
  available: () => available,
  encrypt: (s) => Buffer.from(s.split('').reverse().join(''), 'utf8'),
  decrypt: (b) => b.toString('utf8').split('').reverse().join('')
})

const dirs: string[] = []
const cores: Core[] = []

function makeCore(cipher = fakeCipher()): Core {
  const dir = mkdtempSync(join(tmpdir(), 'babu-test-'))
  dirs.push(dir)
  const core = createCore({ version: '0.0.0-test', dataDir: dir, cipher, picturesDir: dir })
  cores.push(core)
  return core
}

afterEach(() => {
  for (const c of cores.splice(0)) c.close()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('settings', () => {
  it('falls back to defaults for wrong types and unknown keys', () => {
    const s = sanitizeSettings({ theme: 'neon', freeOnly: 'yes', delayMinMs: 5000, delayMaxMs: 1000 } as never)
    expect(s.theme).toBe('system')
    expect(s.freeOnly).toBe(true)
    expect(s.delayMinMs).toBe(5000)
    expect(s.delayMaxMs).toBe(5000)
  })

  it('persists updates', () => {
    const core = makeCore()
    expect(core.settings.get()).toEqual(DEFAULT_SETTINGS)
    core.settings.update({ theme: 'dark', freeOnly: false })
    expect(core.settings.get()).toMatchObject({ theme: 'dark', freeOnly: false })
  })
})

describe('db', () => {
  it('records the schema version', () => {
    const core = makeCore()
    const row = core.db.prepare('PRAGMA user_version').get() as { user_version: number }
    expect(row.user_version).toBe(SCHEMA_VERSION)
  })
})

describe('token store', () => {
  it('round-trips and reports a hint only', () => {
    const core = makeCore()
    const plain = (): object => {
      const { accounts: _a, ...rest } = core.account()
      return rest
    }
    expect(plain()).toEqual({ tokenStatus: 'none' })
    core.tokens.write('  pst-abcdef1234  ')
    expect(plain()).toEqual({ tokenStatus: 'ok', tokenHint: '1234' })
    // The account list shows the same hint and never the token.
    expect(JSON.stringify(core.account())).not.toContain('abcdef')
  })

  it('reports locked without touching the file when encryption is unavailable', () => {
    const dir = mkdtempSync(join(tmpdir(), 'babu-test-'))
    dirs.push(dir)
    const a = createCore({ version: 't', dataDir: dir, picturesDir: dir, cipher: fakeCipher(true) })
    a.tokens.write('pst-xyz')
    a.close()
    const b = createCore({ version: 't', dataDir: dir, picturesDir: dir, cipher: fakeCipher(false) })
    cores.push(b)
    expect(b.account()).toMatchObject({ tokenStatus: 'locked' })
    expect(() => b.tokens.write('pst-new')).toThrow()
  })
})

describe('server', () => {
  const PORT = 45678
  const url = (path: string): string => `http://127.0.0.1:${PORT}${path}`

  it('rejects requests without the key', async () => {
    const app = buildApp(makeCore(), 'secret', () => PORT)
    const res = await app.request(url('/api/health'), { headers: { host: `127.0.0.1:${PORT}` } })
    expect(res.status).toBe(401)
  })

  it('rejects a foreign Host header', async () => {
    const app = buildApp(makeCore(), 'secret', () => PORT)
    const res = await app.request(url('/api/health'), {
      headers: { host: 'evil.example:80', [KEY_HEADER]: 'secret' }
    })
    expect(res.status).toBe(403)
  })

  it('serves settings with the key', async () => {
    const core = makeCore()
    const app = buildApp(core, 'secret', () => PORT)
    const headers = { host: `127.0.0.1:${PORT}`, [KEY_HEADER]: 'secret', 'content-type': 'application/json' }
    const put = await app.request(url('/api/settings'), {
      method: 'PUT',
      headers,
      body: JSON.stringify({ theme: 'light' })
    })
    expect(put.status).toBe(200)
    const got = (await (await app.request(url("/api/settings"), { headers })).json()) as { theme: string }
    expect(got.theme).toBe('light')
  })
})
