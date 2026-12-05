import { resolve } from 'node:path'
import type { Db } from './db'
import type { ImageRecord, ImageSource, LibraryQuery } from '@shared/api'

interface Row {
  id: number
  path: string
  source: ImageSource
  created_at: number
  model: string | null
  seed: number | null
  width: number
  height: number
  params: string | null
  favorite: number
  scene_id: number | null
}

function toRecord(r: Row): ImageRecord {
  return {
    id: r.id,
    path: r.path,
    source: r.source,
    createdAt: r.created_at,
    model: r.model,
    seed: r.seed,
    width: r.width,
    height: r.height,
    params: r.params ? (JSON.parse(r.params) as ImageRecord['params']) : null,
    favorite: r.favorite === 1,
    sceneId: r.scene_id
  }
}

const COLUMNS = 'id, path, source, created_at, model, seed, width, height, params, favorite, scene_id'

/** Every column of an images row, kept while a delete can still be undone. */
export interface RawImageRow {
  id: number
  path: string
  source: string
  created_at: number
  model: string | null
  seed: number | null
  width: number
  height: number
  params: string | null
  payload: string | null
  favorite: number
  scene_id: number | null
  request_hash: string | null
}

const RAW_COLUMNS = ['id', 'path', 'source', 'created_at', 'model', 'seed', 'width', 'height', 'params', 'payload', 'favorite', 'scene_id', 'request_hash'] as const

/** `\` escapes % and _ so they match literally. */
const like = (t: string): string => `%${t.replace(/[\\%_]/g, (m) => `\\${m}`)}%`

export class ImagesRepo {
  constructor(private readonly db: Db) {}

  insert(
    rec: Omit<ImageRecord, 'id' | 'favorite' | 'sceneId'> & {
      payload?: string
      sceneId?: number | null
      requestHash?: string
      /** Text entries kept here because the file was saved without them. */
      meta?: Record<string, string>
    }
  ): ImageRecord {
    const result = this.db
      .prepare(
        `INSERT INTO images (path, source, created_at, model, seed, width, height, params, payload, scene_id, request_hash, meta)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        rec.path,
        rec.source,
        rec.createdAt,
        rec.model,
        rec.seed,
        rec.width,
        rec.height,
        rec.params ? JSON.stringify(rec.params) : null,
        rec.payload ?? null,
        rec.sceneId ?? null,
        rec.requestHash ?? null,
        rec.meta ? JSON.stringify(rec.meta) : null
      )
    return this.get(Number(result.lastInsertRowid))!
  }

  /** The generation text kept for an image whose file was saved without it, if any. */
  storedMeta(id: number): Record<string, string> | null {
    const row = this.db.prepare('SELECT meta FROM images WHERE id = ?').get(id) as { meta: string | null } | undefined
    if (!row?.meta) return null
    try {
      return JSON.parse(row.meta) as Record<string, string>
    } catch {
      return null
    }
  }

  get(id: number): ImageRecord | null {
    const row = this.db.prepare(`SELECT ${COLUMNS} FROM images WHERE id = ?`).get(id) as Row | undefined
    return row ? toRecord(row) : null
  }

  list(source: ImageSource, limit = 200, beforeId?: number): ImageRecord[] {
    const rows = (
      beforeId
        ? this.db
            .prepare(`SELECT ${COLUMNS} FROM images WHERE source = ? AND id < ? ORDER BY id DESC LIMIT ?`)
            .all(source, beforeId, limit)
        : this.db.prepare(`SELECT ${COLUMNS} FROM images WHERE source = ? ORDER BY id DESC LIMIT ?`).all(source, limit)
    ) as unknown as Row[]
    return rows.map(toRecord)
  }

  /** Every source, newest first (the Main history shows images from all modes). */
  listAll(limit = 200, beforeId?: number): ImageRecord[] {
    const rows = (
      beforeId
        ? this.db.prepare(`SELECT ${COLUMNS} FROM images WHERE id < ? ORDER BY id DESC LIMIT ?`).all(beforeId, limit)
        : this.db.prepare(`SELECT ${COLUMNS} FROM images ORDER BY id DESC LIMIT ?`).all(limit)
    ) as unknown as Row[]
    return rows.map(toRecord)
  }

  forScene(sceneId: number, favoritesOnly = false): ImageRecord[] {
    const rows = this.db
      .prepare(`SELECT ${COLUMNS} FROM images WHERE scene_id = ? ${favoritesOnly ? 'AND favorite = 1' : ''} ORDER BY id DESC`)
      .all(sceneId) as unknown as Row[]
    return rows.map(toRecord)
  }

  /** Image count and newest image for each scene. */
  sceneStats(sceneIds: number[]): Map<number, { count: number; cover: number | null }> {
    const out = new Map<number, { count: number; cover: number | null }>()
    if (!sceneIds.length) return out
    const rows = this.db
      .prepare(
        `SELECT scene_id, COUNT(*) AS n, MAX(id) AS newest, MAX(CASE WHEN favorite = 1 THEN id END) AS fav
         FROM images WHERE scene_id IN (${sceneIds.map(() => '?').join(',')}) GROUP BY scene_id`
      )
      .all(...sceneIds) as { scene_id: number; n: number; newest: number; fav: number | null }[]
    for (const r of rows) out.set(r.scene_id, { count: r.n, cover: r.fav ?? r.newest })
    return out
  }

  /** Points every image of a scene stored under folder `from` at the same file under `to`. */
  movePrefix(sceneId: number, from: string, to: string): void {
    const rows = this.db.prepare('SELECT id, path FROM images WHERE scene_id = ?').all(sceneId) as { id: number; path: string }[]
    const set = this.db.prepare('UPDATE images SET path = ? WHERE id = ?')
    const norm = (p: string): string => p.replace(/\\/g, '/').toLowerCase()
    const prefix = norm(from).replace(/\/$/, '') + '/'
    const cut = from.replace(/[\\/]$/, '').length
    for (const r of rows) {
      if (norm(r.path).startsWith(prefix)) set.run(to.replace(/[\\/]$/, '') + r.path.slice(cut), r.id)
    }
  }

  /** The library record of a file, if the app knows it (case-insensitive on Windows paths). */
  byPath(path: string): ImageRecord | null {
    const row = this.db.prepare(`SELECT ${COLUMNS} FROM images WHERE lower(path) = lower(?) LIMIT 1`).get(path) as Row | undefined
    return row ? toRecord(row) : null
  }

  /** Images made with exactly this request (see `requestHash`), newest first. */
  byRequest(hash: string): ImageRecord[] {
    return (this.db.prepare(`SELECT ${COLUMNS} FROM images WHERE request_hash = ? ORDER BY id DESC`).all(hash) as unknown as Row[]).map(toRecord)
  }

  /** Generated images (Main and scenes) created at or after `since` (ms). */
  countGeneratedSince(since: number): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM images WHERE created_at >= ? AND source IN ('basic', 'scene')").get(since) as { n: number }).n
  }

  /** Records for many files at once, keyed by the lower-case resolved path. */
  byPaths(paths: string[]): Map<string, ImageRecord> {
    const out = new Map<string, ImageRecord>()
    for (let i = 0; i < paths.length; i += 500) {
      const chunk = paths.slice(i, i + 500).map((p) => p.toLowerCase())
      if (!chunk.length) continue
      const rows = this.db.prepare(`SELECT ${COLUMNS} FROM images WHERE lower(path) IN (${chunk.map(() => 'lower(?)').join(',')})`).all(...chunk) as unknown as Row[]
      for (const r of rows) out.set(resolve(r.path).toLowerCase(), toRecord(r))
    }
    return out
  }

  setFavorite(id: number, favorite: boolean): ImageRecord | null {
    this.db.prepare('UPDATE images SET favorite = ? WHERE id = ?').run(favorite ? 1 : 0, id)
    return this.get(id)
  }

  /**
   * Library search. Filters combine with AND; `text` matches the stored prompt or the file name.
   * `cards` are the character cards to look for. New images know their cards. Older ones match by
   * the card's name if they have names, otherwise by its prompt.
   */
  query(f: LibraryQuery, cards: { id: number; name: string; prompt: string }[] = []): { items: ImageRecord[]; total: number } {
    const where: string[] = []
    const args: (string | number)[] = []
    if (f.sources?.length) {
      where.push(`source IN (${f.sources.map(() => '?').join(',')})`)
      args.push(...f.sources)
    }
    if (f.favorite) where.push('favorite = 1')
    if (f.since) {
      where.push('created_at >= ?')
      args.push(f.since)
    }
    if (f.model) {
      where.push('model = ?')
      args.push(f.model)
    }
    if (f.shape) where.push(f.shape === 'portrait' ? 'height > width' : f.shape === 'landscape' ? 'width > height' : 'width = height AND width > 0')
    if (f.characters?.length) {
      const each = cards.map((c) => {
        args.push(c.id, c.name, c.prompt.replace(/^[\s,]+|[\s,]+$/g, ''))
        return `EXISTS (SELECT 1 FROM json_each(images.params, '$.characters') c WHERE CASE
          WHEN json_extract(c.value, '$.cardId') IS NOT NULL THEN json_extract(c.value, '$.cardId') = ?
          WHEN json_extract(c.value, '$.name') IS NOT NULL THEN json_extract(c.value, '$.name') = ?
          ELSE trim(json_extract(c.value, '$.prompt'), ', ' || char(9, 10, 13)) = ? AND trim(json_extract(c.value, '$.prompt'), ', ' || char(9, 10, 13)) <> '' END)`
      })
      // Only cards that were deleted meanwhile: nothing to find.
      where.push(each.length ? `(${each.join(f.charactersAll ? ' AND ' : ' OR ')})` : '0')
    }
    if (f.text?.trim()) {
      // Comma-separated terms; each must match the prompt or the file name. "-term" excludes.
      for (const raw of f.text.split(',')) {
        const t = raw.trim()
        if (!t || t === '-') continue
        if (t.startsWith('-')) {
          where.push("(params IS NULL OR params NOT LIKE ? ESCAPE '\\')")
          args.push(like(t.slice(1).trim()))
        } else {
          where.push("(params LIKE ? ESCAPE '\\' OR path LIKE ? ESCAPE '\\')")
          args.push(like(t), like(t))
        }
      }
    }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : ''
    const total = (this.db.prepare(`SELECT COUNT(*) AS n FROM images ${w}`).get(...args) as { n: number }).n
    const rows = this.db
      .prepare(`SELECT ${COLUMNS} FROM images ${w} ORDER BY id ${f.order === 'oldest' ? 'ASC' : 'DESC'} LIMIT ? OFFSET ?`)
      .all(...args, Math.min(500, f.limit ?? 120), f.offset ?? 0) as unknown as Row[]
    return { items: rows.map(toRecord), total }
  }

  /**
   * Points records at a renamed or moved file or folder. `from` and `to` are full paths; records
   * of files inside a moved folder follow it.
   */
  relocate(from: string, to: string): number {
    // Same path, or a path inside it (the next character is a separator).
    const rows = (this.db.prepare('SELECT id, path FROM images WHERE substr(lower(path), 1, ?) = lower(?)').all(from.length, from) as { id: number; path: string }[]).filter(
      (r) => r.path.length === from.length || r.path[from.length] === '\\' || r.path[from.length] === '/'
    )
    const set = this.db.prepare('UPDATE images SET path = ? WHERE id = ?')
    for (const r of rows) set.run(to + r.path.slice(from.length), r.id)
    return rows.length
  }

  models(): string[] {
    return (this.db.prepare('SELECT DISTINCT model FROM images WHERE model IS NOT NULL ORDER BY model').all() as { model: string }[]).map((r) => r.model)
  }

  /** Removes and returns the rows of a file (case-insensitive path), for an undoable delete. */
  takeRaw(path: string): RawImageRow[] {
    const rows = this.db.prepare(`SELECT ${RAW_COLUMNS.join(', ')} FROM images WHERE lower(path) = lower(?)`).all(path) as unknown as RawImageRow[]
    if (rows.length) this.db.prepare('DELETE FROM images WHERE lower(path) = lower(?)').run(path)
    return rows
  }

  /** Puts rows taken by `takeRaw` back, pointing at `path`. Ids are kept (they are never reused). */
  putRaw(rows: RawImageRow[], path: string): void {
    const insert = this.db.prepare(`INSERT OR REPLACE INTO images (${RAW_COLUMNS.join(', ')}) VALUES (${RAW_COLUMNS.map(() => '?').join(', ')})`)
    for (const r of rows) insert.run(...RAW_COLUMNS.map((c) => (c === 'path' ? path : r[c])))
  }

  /** Removes the history row only. The file on disk stays. */
  remove(id: number): void {
    this.db.prepare('DELETE FROM images WHERE id = ?').run(id)
  }
}
