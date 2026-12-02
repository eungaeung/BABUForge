import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import JSZip from 'jszip'
import { SCHEMA_VERSION, type Db } from './db'

/**
 * Backups of the app's own data: the database and the files it points into inside the data
 * folder (references, vibes, masks, character pictures, added fonts). Generated images stay where they are (the save folders);
 * the NAI token is never included (it is encrypted for this Windows account only).
 */

const FOLDERS = ['refs', 'vibes', 'masks', 'characters', 'fonts']
const PENDING = 'restore-pending.zip'

interface Manifest {
  app: 'BABUForge'
  version: string
  schema: number
  createdAt: number
  /** The data folder the backup came from; paths inside it are moved to the new folder on restore. */
  dataDir: string
}

function walk(dir: string): string[] {
  if (!existsSync(dir)) return []
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...walk(p))
    else out.push(p)
  }
  return out
}

/** A backup ZIP of the current data. */
export async function createBackup(db: Db, dataDir: string, version: string): Promise<Uint8Array> {
  const zip = new JSZip()
  const tmp = join(dataDir, `backup-${Date.now()}.db`)
  // VACUUM INTO writes a consistent copy while the app keeps running.
  db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`)
  try {
    zip.file('babuforge.db', readFileSync(tmp))
  } finally {
    rmSync(tmp, { force: true })
  }
  for (const folder of FOLDERS) {
    for (const file of walk(join(dataDir, folder))) zip.file(relative(dataDir, file).split(sep).join('/'), readFileSync(file))
  }
  const manifest: Manifest = { app: 'BABUForge', version, schema: SCHEMA_VERSION, createdAt: Date.now(), dataDir }
  zip.file('manifest.json', JSON.stringify(manifest, null, 2))
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } })
}

/** Checks a backup and keeps it to be applied on the next start. */
export async function stageRestore(data: Uint8Array, dataDir: string): Promise<Manifest> {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(data)
  } catch {
    throw new Error('백업 파일(ZIP)이 아닙니다')
  }
  const m = zip.file('manifest.json')
  if (!m || !zip.file('babuforge.db')) throw new Error('BABUForge 백업이 아닙니다')
  const manifest = JSON.parse(await m.async('string')) as Manifest
  if (manifest.app !== 'BABUForge') throw new Error('BABUForge 백업이 아닙니다')
  if (manifest.schema > SCHEMA_VERSION) throw new Error('더 새 버전의 앱에서 만든 백업입니다. 앱을 먼저 업데이트하세요.')
  for (const name of Object.keys(zip.files)) {
    if (name.includes('..') || name.startsWith('/') || /^[a-z]:/i.test(name)) throw new Error('백업 안에 잘못된 경로가 있습니다')
  }
  writeFileSync(join(dataDir, PENDING), data)
  return manifest
}

export function hasPendingRestore(dataDir: string): boolean {
  return existsSync(join(dataDir, PENDING))
}

export function cancelPendingRestore(dataDir: string): void {
  rmSync(join(dataDir, PENDING), { force: true })
}

/**
 * Applies a staged backup before the database opens: the current data moves to
 * `backups/before-restore-<time>/`, the backup is unpacked, and paths that pointed into the
 * backup's data folder are moved to this one.
 */
export async function applyPendingRestore(dataDir: string, dbFile: string): Promise<boolean> {
  const pending = join(dataDir, PENDING)
  if (!existsSync(pending)) return false
  const zip = await JSZip.loadAsync(readFileSync(pending))
  const manifest = JSON.parse(await zip.file('manifest.json')!.async('string')) as Manifest
  const keep = join(dataDir, 'backups', `before-restore-${new Date().toISOString().replace(/[:.]/g, '-')}`)
  mkdirSync(keep, { recursive: true })
  for (const name of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) {
    if (existsSync(name)) renameSync(name, join(keep, name.split(/[\\/]/).pop()!))
  }
  for (const folder of FOLDERS) {
    if (existsSync(join(dataDir, folder))) renameSync(join(dataDir, folder), join(keep, folder))
  }
  for (const [name, entry] of Object.entries(zip.files)) {
    if (entry.dir || name === 'manifest.json') continue
    const target = name === 'babuforge.db' ? dbFile : join(dataDir, ...name.split('/'))
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, await entry.async('uint8array'))
  }
  if (manifest.dataDir && manifest.dataDir !== dataDir) movePaths(dbFile, manifest.dataDir, dataDir)
  unlinkSync(pending)
  return true
}

/** Rewrites stored paths under `from` to `to` (plain text and JSON-escaped). */
function movePaths(dbFile: string, from: string, to: string): void {
  const db = new DatabaseSync(dbFile)
  try {
    const pairs: [string, string][] = [
      [from, to],
      [JSON.stringify(from).slice(1, -1), JSON.stringify(to).slice(1, -1)]
    ]
    const columns: [string, string][] = [
      ['refs', 'image_path'],
      ['vibes', 'image_path'],
      ['characters', 'image_path'],
      ['scenes', 'own_chars'],
      ['workspaces', 'data']
    ]
    for (const [table, col] of columns) {
      const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)
      if (!exists) continue
      for (const [a, b] of pairs) db.prepare(`UPDATE ${table} SET ${col} = REPLACE(${col}, ?, ?) WHERE instr(${col}, ?) > 0`).run(a, b, a)
    }
  } finally {
    db.close()
  }
}

/** Keeps one database copy per day in `backups/`, the last `keep` days. */
export function dailySnapshot(db: Db, dataDir: string, keep = 7, now = new Date()): string | null {
  const dir = join(dataDir, 'backups')
  mkdirSync(dir, { recursive: true })
  const day = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
  const file = join(dir, `daily-${day}.db`)
  if (existsSync(file)) return null
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`)
  const old = readdirSync(dir)
    .filter((n) => /^daily-\d{8}\.db$/.test(n))
    .sort()
  for (const n of old.slice(0, Math.max(0, old.length - keep))) rmSync(join(dir, n), { force: true })
  return file
}
