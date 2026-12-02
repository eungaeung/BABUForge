import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { transaction, type Db } from './db'
import { TreeError, type TreeRepo } from './tree-repo'
import { clampVibe, encodingKey, type VibeItem, type VibeSend } from '@shared/vibes'

interface Row {
  id: number
  folder_id: number | null
  name: string
  image_path: string
  strength: number
  info_extracted: number
  encodings: string
}

const toItem = (r: Row): VibeItem => ({
  id: r.id,
  folderId: r.folder_id,
  name: r.name,
  strength: r.strength,
  infoExtracted: r.info_extracted,
  encoded: Object.keys(parseEncodings(r.encodings))
})

function parseEncodings(text: string): Record<string, string> {
  try {
    const o = JSON.parse(text) as unknown
    return o && typeof o === 'object' ? (o as Record<string, string>) : {}
  } catch {
    return {}
  }
}

/** The picture alone as a PNG, upright and without metadata. */
export function plainPng(data: Uint8Array): Promise<Buffer> {
  return sharp(data, { failOn: 'none' }).rotate().png().toBuffer()
}

/** Vibe transfer images, kept as files under `dataDir/vibes`, with cached encodings per model and value. */
export class VibesRepo {
  constructor(
    private readonly db: Db,
    private readonly tree: TreeRepo,
    private readonly dir: string
  ) {}

  private row(id: number): Row | undefined {
    return this.db.prepare('SELECT id, folder_id, name, image_path, strength, info_extracted, encodings FROM vibes WHERE id = ?').get(id) as Row | undefined
  }

  get(id: number): VibeItem | null {
    const r = this.row(id)
    return r ? toItem(r) : null
  }

  getMany(ids: number[]): VibeItem[] {
    return ids.map((id) => this.get(id)).filter((x): x is VibeItem => x !== null)
  }

  imagePath(id: number): string | null {
    return this.row(id)?.image_path ?? null
  }

  /** What one job sends for these vibes (missing images are skipped). */
  sends(ids: number[]): VibeSend[] {
    return ids.flatMap((id) => {
      const r = this.row(id)
      return r && existsSync(r.image_path) ? [{ id, imagePath: r.image_path, strength: r.strength, infoExtracted: r.info_extracted }] : []
    })
  }

  /**
   * Stores the image as a PNG without metadata (what gets uploaded for encoding), so the
   * prompt of a generated picture is not sent along with it.
   */
  async create(folderId: number | null, name: string, data: Uint8Array): Promise<VibeItem> {
    return this.add(folderId, name, await plainPng(data))
  }

  /** Adds a vibe from a PNG made by `plainPng`. Values that are not given get the defaults. */
  add(folderId: number | null, name: string, png: Uint8Array, values: { strength?: unknown; infoExtracted?: unknown } = {}): VibeItem {
    if (folderId !== null && !this.tree.folder(folderId)) throw new TreeError('폴더를 찾을 수 없습니다')
    const v = clampVibe(values)
    mkdirSync(this.dir, { recursive: true })
    const path = join(this.dir, `${randomUUID()}.png`)
    writeFileSync(path, png)
    const now = Date.now()
    try {
      const id = Number(
        this.db
          .prepare('INSERT INTO vibes (folder_id, sort_key, name, image_path, strength, info_extracted, encodings, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(folderId, this.tree.nextKey(folderId), name.trim() || '바이브', path, v.strength, v.infoExtracted, '{}', now, now).lastInsertRowid
      )
      return this.get(id)!
    } catch (err) {
      rmSync(path, { force: true })
      throw err
    }
  }

  async createFromFile(folderId: number | null, file: string): Promise<VibeItem> {
    if (!existsSync(file)) throw new TreeError('파일을 찾을 수 없습니다')
    return this.create(folderId, file.split(/[\\/]/).pop()!.replace(extname(file), ''), readFileSync(file))
  }

  update(id: number, patch: { name?: string; strength?: number; infoExtracted?: number }): VibeItem {
    const cur = this.get(id)
    if (!cur) throw new TreeError('바이브를 찾을 수 없습니다')
    const v = clampVibe({ strength: patch.strength ?? cur.strength, infoExtracted: patch.infoExtracted ?? cur.infoExtracted })
    this.db
      .prepare('UPDATE vibes SET name = ?, strength = ?, info_extracted = ?, updated_at = ? WHERE id = ?')
      .run(patch.name?.trim() || cur.name, v.strength, v.infoExtracted, Date.now(), id)
    return this.get(id)!
  }

  remove(id: number): void {
    const r = this.row(id)
    if (!r) return
    transaction(this.db, () => {
      this.db.prepare('DELETE FROM vibes WHERE id = ?').run(id)
      this.tree.compact(r.folder_id)
    })
    if (r.image_path.toLowerCase().startsWith(this.dir.toLowerCase())) rmSync(r.image_path, { force: true })
  }

  encoding(id: number, model: string, infoExtracted: number): string | null {
    const r = this.row(id)
    return r ? (parseEncodings(r.encodings)[encodingKey(model, infoExtracted)] ?? null) : null
  }

  saveEncoding(id: number, model: string, infoExtracted: number, encoding: string): void {
    const r = this.row(id)
    if (!r) return
    const all = { ...parseEncodings(r.encodings), [encodingKey(model, infoExtracted)]: encoding }
    this.db.prepare('UPDATE vibes SET encodings = ? WHERE id = ?').run(JSON.stringify(all), id)
  }
}
