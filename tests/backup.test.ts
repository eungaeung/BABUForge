import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, expect, it } from 'vitest'
import { createCore } from '@core/core'
import { applyPendingRestore, createBackup, dailySnapshot, stageRestore } from '@core/backup'

const cipher = { available: () => true, encrypt: (s: string) => Buffer.from(s), decrypt: (b: Buffer) => b.toString() }
const dirs: string[] = []
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'babu-backup-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

it('restores a backup into another data folder and moves stored paths there', async () => {
  const a = tmp()
  const core = createCore({ version: '0.1.0', dataDir: a, picturesDir: a, cipher })
  core.characters.create({ folderId: null, name: '하루', prompt: 'girl', negativePrompt: '' })
  const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#f00' } }).png().toBuffer()
  const ref = core.refs.create(null, '빨강', png, 'r.png')
  const vibe = await core.vibes.create(null, '바이브', png)
  core.tokens.write('pst-secret')
  const zip = await createBackup(core.db, a, core.version)
  core.close()

  const b = tmp()
  await stageRestore(zip, b)
  expect(await applyPendingRestore(b, join(b, 'babuforge.db'))).toBe(true)
  const restored = createCore({ version: '0.1.0', dataDir: b, picturesDir: b, cipher })
  try {
    expect(restored.trees.character.data().items.map((c) => c.name)).toEqual(['하루'])
    const refPath = restored.refs.imagePath(ref.id)!
    expect(refPath.startsWith(b)).toBe(true)
    expect(existsSync(refPath)).toBe(true)
    expect(restored.vibes.imagePath(vibe.id)!.startsWith(b)).toBe(true)
    // The token is never part of a backup.
    expect(restored.account().tokenStatus).toBe('none')
  } finally {
    restored.close()
  }
})

it('keeps the replaced data and refuses files that are not backups', async () => {
  const a = tmp()
  const core = createCore({ version: '0.1.0', dataDir: a, picturesDir: a, cipher })
  const zip = await createBackup(core.db, a, core.version)
  core.close()
  await expect(stageRestore(new Uint8Array([1, 2, 3]), a)).rejects.toThrow('ZIP')
  await stageRestore(zip, a)
  await applyPendingRestore(a, join(a, 'babuforge.db'))
  expect(readdirSync(join(a, 'backups')).some((n) => n.startsWith('before-restore-'))).toBe(true)
})

it('keeps one database copy per day, seven at most', () => {
  const a = tmp()
  const core = createCore({ version: '0.1.0', dataDir: a, picturesDir: a, cipher })
  try {
    for (let d = 1; d <= 9; d++) dailySnapshot(core.db, a, 7, new Date(2026, 10, d))
    const daily = readdirSync(join(a, 'backups')).filter((n) => n.startsWith('daily-'))
    expect(daily).toHaveLength(7)
    expect(daily).not.toContain('daily-20261101.db')
  } finally {
    core.close()
  }
})
