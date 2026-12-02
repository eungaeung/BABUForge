import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import type { Db } from './db'
import { transaction } from './db'
import { cleanAlpha } from './detail-inpaint'
import type { TreeRepo } from './tree-repo'
import { TreeError } from './tree-repo'
import { bucketFor, canvasFor, DEFAULT_REF_SETTINGS, sanitizeRefSettings, type ReferenceItem, type RefSettings } from '@shared/references'
import { isV5 } from '@shared/nai/models'

interface Row {
  id: number
  folder_id: number | null
  name: string
  image_path: string | null
  settings: string | null
}

const toItem = (r: Row): ReferenceItem => {
  let s: unknown = null
  try {
    s = r.settings ? JSON.parse(r.settings) : null
  } catch {
    // Damaged settings: defaults.
  }
  return { id: r.id, folderId: r.folder_id, name: r.name, settings: sanitizeRefSettings(s ?? DEFAULT_REF_SETTINGS) }
}

const IMG = new Set(['.png', '.webp', '.jpg', '.jpeg'])

/**
 * Library references: an image copied into `<dataDir>/refs` plus its settings, kept in the
 * "reference" folder tree. Characters can be linked to references (sent together).
 */
export class RefsRepo {
  constructor(
    private readonly db: Db,
    private readonly tree: TreeRepo,
    private readonly dir: string
  ) {}

  get(id: number): ReferenceItem | null {
    const r = this.db.prepare('SELECT id, folder_id, name, image_path, settings FROM refs WHERE id = ?').get(id) as Row | undefined
    return r ? toItem(r) : null
  }

  imagePath(id: number): string | null {
    const r = this.db.prepare('SELECT image_path FROM refs WHERE id = ?').get(id) as { image_path: string | null } | undefined
    return r?.image_path ?? null
  }

  getMany(ids: number[]): ReferenceItem[] {
    return ids.map((id) => this.get(id)).filter((x): x is ReferenceItem => x !== null)
  }

  /** Saves image bytes into the refs folder and returns the stored path. */
  storeImage(data: Uint8Array, name: string, sub = ''): string {
    const ext = IMG.has(extname(name).toLowerCase()) ? extname(name).toLowerCase() : '.png'
    const dir = sub ? join(this.dir, sub) : this.dir
    mkdirSync(dir, { recursive: true })
    const path = join(dir, `${randomUUID()}${ext}`)
    writeFileSync(path, data)
    return path
  }

  create(folderId: number | null, name: string, data: Uint8Array, fileName: string, settings: RefSettings = DEFAULT_REF_SETTINGS): ReferenceItem {
    if (folderId !== null && !this.tree.folder(folderId)) throw new TreeError('폴더를 찾을 수 없습니다')
    const path = this.storeImage(data, fileName)
    const now = Date.now()
    try {
      const id = Number(
        this.db
          .prepare('INSERT INTO refs (folder_id, sort_key, name, image_path, settings, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(folderId, this.tree.nextKey(folderId), name.trim() || '레퍼런스', path, JSON.stringify(sanitizeRefSettings(settings)), now, now).lastInsertRowid
      )
      return this.get(id)!
    } catch (err) {
      rmSync(path, { force: true })
      throw err
    }
  }

  /** A reference made from a file on disk (copied, so moving the original later is fine). */
  createFromFile(folderId: number | null, file: string, name: string): ReferenceItem {
    if (!existsSync(file)) throw new TreeError('파일을 찾을 수 없습니다')
    return this.create(folderId, name, readFileSync(file), file)
  }

  update(id: number, patch: { name?: string; settings?: Partial<RefSettings> }): ReferenceItem {
    const cur = this.get(id)
    if (!cur) throw new TreeError('레퍼런스를 찾을 수 없습니다')
    const name = patch.name?.trim() || cur.name
    const settings = sanitizeRefSettings({ ...cur.settings, ...(patch.settings ?? {}) })
    this.db.prepare('UPDATE refs SET name = ?, settings = ?, updated_at = ? WHERE id = ?').run(name, JSON.stringify(settings), Date.now(), id)
    return this.get(id)!
  }

  /** Removes the reference, its links and its stored image. */
  remove(id: number): void {
    const cur = this.get(id)
    if (!cur) return
    const path = this.imagePath(id)
    transaction(this.db, () => {
      this.db.prepare('DELETE FROM character_refs WHERE ref_id = ?').run(id)
      this.db.prepare('DELETE FROM refs WHERE id = ?').run(id)
      this.tree.compact(cur.folderId)
    })
    if (path && path.toLowerCase().startsWith(this.dir.toLowerCase())) rmSync(path, { force: true })
  }

  linksOf(characterId: number): number[] {
    return (this.db.prepare('SELECT ref_id FROM character_refs WHERE character_id = ? ORDER BY sort_key').all(characterId) as { ref_id: number }[]).map(
      (r) => r.ref_id
    )
  }

  /** Every character → reference link, for "show references linked to characters". */
  allLinks(): { characterId: number; refId: number }[] {
    return (this.db.prepare('SELECT character_id, ref_id FROM character_refs ORDER BY character_id, sort_key').all() as { character_id: number; ref_id: number }[]).map(
      (r) => ({ characterId: r.character_id, refId: r.ref_id })
    )
  }

  setLinks(characterId: number, refIds: number[]): number[] {
    transaction(this.db, () => {
      this.db.prepare('DELETE FROM character_refs WHERE character_id = ?').run(characterId)
      const ins = this.db.prepare('INSERT OR IGNORE INTO character_refs (character_id, ref_id, sort_key) VALUES (?, ?, ?)')
      ;[...new Set(refIds)].filter((id) => this.get(id)).forEach((id, i) => ins.run(characterId, id, i))
    })
    return this.linksOf(characterId)
  }
}

/** Copy a library file into the refs folder (used for scene-only references). */
export function copyIntoRefs(dir: string, file: string): string {
  mkdirSync(join(dir, 'scene'), { recursive: true })
  const path = join(dir, 'scene', `${randomUUID()}${extname(file).toLowerCase() || '.png'}`)
  copyFileSync(file, path)
  return path
}

/**
 * Fits a reference image to what the model expects and returns base64 PNG.
 * V5: cover-resize to the nearest ~1 MP bucket and center-crop. V4.5: pad onto a black canvas.
 */
export async function prepareRefImage(data: Buffer, model: string): Promise<string> {
  const meta = await sharp(data).metadata()
  const w = meta.width ?? 1
  const h = meta.height ?? 1
  if (isV5(model)) {
    const b = bucketFor(w, h)
    const png =
      w === b.w && h === b.h
        ? await sharp(data).png().toBuffer()
        : await sharp(data).resize(b.rw, b.rh, { fit: 'fill' }).extract({ left: b.left, top: b.top, width: b.w, height: b.h }).png().toBuffer()
    return png.toString('base64')
  }
  const c = canvasFor(w, h)
  const png = await sharp(data).resize(c.w, c.h, { fit: 'contain', background: { r: 0, g: 0, b: 0 } }).png().toBuffer()
  return png.toString('base64')
}

/**
 * I2I source image at the request size (NovelAI rejects sizes that are not multiples of 64).
 * As in the web client, models that know transparency get it as it is (`keepAlpha`), the others get
 * transparent parts on white. Without alpha, what is hidden there would show up in the result.
 */
export async function prepareSourceImage(data: Buffer, width: number, height: number, keepAlpha = false): Promise<string> {
  if (keepAlpha) {
    const { data: rgba, info } = await sharp(data).toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const clean = sharp(cleanAlpha(rgba), { raw: { width: info.width, height: info.height, channels: 4 } })
    return (await clean.resize(width, height, { fit: 'fill' }).png().toBuffer()).toString('base64')
  }
  return (await sharp(data).resize(width, height, { fit: 'fill' }).flatten({ background: '#ffffff' }).png().toBuffer()).toString('base64')
}

/**
 * Inpainting mask: binarized (white = regenerate) and snapped to 8×8 blocks at the request size.
 * Any block with a little white becomes white, so thin strokes are not lost.
 */
export async function prepareMask(data: Buffer, width: number, height: number): Promise<string> {
  const mw = Math.max(1, Math.round(width / 8))
  const mh = Math.max(1, Math.round(height / 8))
  const small = await sharp(data).flatten({ background: '#000000' }).greyscale().resize(mw, mh, { fit: 'fill' }).raw().toBuffer()
  const rgb = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++) {
    const sy = Math.min(mh - 1, Math.floor(y / 8))
    for (let x = 0; x < width; x++) {
      const v = (small[sy * mw + Math.min(mw - 1, Math.floor(x / 8))] ?? 0) > 25 ? 255 : 0
      const o = (y * width + x) * 3
      rgb[o] = v
      rgb[o + 1] = v
      rgb[o + 2] = v
    }
  }
  return (await sharp(rgb, { raw: { width, height, channels: 3 } }).png().toBuffer()).toString('base64')
}
