import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import type { Db } from './db'
import { TreeError, type TreeRepo } from './tree-repo'
import type { CharacterCard, CharacterInput, Fragment, FragmentInput } from '@shared/library-items'

interface CharacterRow {
  id: number
  folder_id: number | null
  name: string
  prompt: string
  negative_prompt: string
}

const toCharacter = (r: CharacterRow): CharacterCard => ({
  id: r.id,
  folderId: r.folder_id,
  name: r.name,
  prompt: r.prompt,
  negativePrompt: r.negative_prompt
})

/** Longest side of a character picture as stored. */
const PICTURE_SIZE = 512

export class CharactersRepo {
  constructor(
    private readonly db: Db,
    private readonly tree: TreeRepo,
    /** Where character pictures are kept. */
    private readonly dir = ''
  ) {}

  imagePath(id: number): string | null {
    const r = this.db.prepare('SELECT image_path FROM characters WHERE id = ?').get(id) as { image_path: string | null } | undefined
    return r?.image_path ?? null
  }

  /** Card id → a token that changes with the picture, for cards that have one. */
  imageTokens(): Map<number, string> {
    const rows = this.db.prepare('SELECT id, image_path FROM characters WHERE image_path IS NOT NULL').all() as { id: number; image_path: string }[]
    return new Map(rows.map((r) => [r.id, basename(r.image_path)]))
  }

  /** Sets the card's picture from image bytes (a small WebP copy is kept). */
  async setImage(id: number, data: Uint8Array): Promise<void> {
    if (!this.get(id)) throw new TreeError('캐릭터를 찾을 수 없습니다')
    if (!this.dir) throw new Error('character picture folder not set')
    let small: Buffer
    try {
      small = await sharp(data).rotate().resize(PICTURE_SIZE, PICTURE_SIZE, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 88 }).toBuffer()
    } catch {
      throw new TreeError('이미지를 읽을 수 없습니다')
    }
    mkdirSync(this.dir, { recursive: true })
    const path = join(this.dir, `${randomUUID()}.webp`)
    writeFileSync(path, small)
    const old = this.imagePath(id)
    this.db.prepare('UPDATE characters SET image_path = ?, updated_at = ? WHERE id = ?').run(path, Date.now(), id)
    this.dropFile(old)
  }

  clearImage(id: number): void {
    const old = this.imagePath(id)
    this.db.prepare('UPDATE characters SET image_path = NULL, updated_at = ? WHERE id = ?').run(Date.now(), id)
    this.dropFile(old)
  }

  private dropFile(path: string | null): void {
    if (!path || !this.dir || !resolve(path).toLowerCase().startsWith(resolve(this.dir).toLowerCase())) return
    try {
      rmSync(path, { force: true })
    } catch {
      // A file still in use stays behind; the card no longer points at it.
    }
  }

  get(id: number): CharacterCard | null {
    const row = this.db
      .prepare('SELECT id, folder_id, name, prompt, negative_prompt FROM characters WHERE id = ?')
      .get(id) as CharacterRow | undefined
    return row ? toCharacter(row) : null
  }

  /** Several cards at once, in the order asked. Missing ids are skipped. */
  getMany(ids: number[]): CharacterCard[] {
    return ids.map((id) => this.get(id)).filter((c): c is CharacterCard => c !== null)
  }

  create(input: CharacterInput): CharacterCard {
    const name = input.name.trim() || '새 캐릭터'
    if (input.folderId !== null && !this.tree.folder(input.folderId)) throw new TreeError('폴더를 찾을 수 없습니다')
    const now = Date.now()
    const res = this.db
      .prepare(
        `INSERT INTO characters (folder_id, sort_key, name, prompt, negative_prompt, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(input.folderId, this.tree.nextKey(input.folderId), name, input.prompt, input.negativePrompt, now, now)
    return this.get(Number(res.lastInsertRowid))!
  }

  /** Edits the card's content. Moving between folders goes through the tree. */
  update(id: number, patch: Partial<Omit<CharacterInput, 'folderId'>>): CharacterCard {
    const cur = this.get(id)
    if (!cur) throw new TreeError('캐릭터를 찾을 수 없습니다')
    const next = { ...cur, ...patch }
    this.db
      .prepare('UPDATE characters SET name = ?, prompt = ?, negative_prompt = ?, updated_at = ? WHERE id = ?')
      .run(next.name.trim() || cur.name, next.prompt, next.negativePrompt, Date.now(), id)
    return this.get(id)!
  }

  remove(id: number): void {
    const cur = this.get(id)
    if (!cur) return
    const picture = this.imagePath(id)
    this.db.prepare('DELETE FROM characters WHERE id = ?').run(id)
    this.tree.compact(cur.folderId)
    this.dropFile(picture)
  }
}

interface FragmentRow {
  id: number
  folder_id: number | null
  name: string
  content: string
}

const toFragment = (r: FragmentRow): Fragment => ({ id: r.id, folderId: r.folder_id, name: r.name, content: r.content })

/** Fragment names are unique (case-insensitive) because prompts refer to them as `<name>`. */
export class FragmentsRepo {
  constructor(
    private readonly db: Db,
    private readonly tree: TreeRepo
  ) {}

  get(id: number): Fragment | null {
    const row = this.db.prepare('SELECT id, folder_id, name, content FROM fragments WHERE id = ?').get(id) as
      | FragmentRow
      | undefined
    return row ? toFragment(row) : null
  }

  byName(name: string): Fragment | null {
    const row = this.db
      .prepare('SELECT id, folder_id, name, content FROM fragments WHERE lower(name) = lower(?)')
      .get(name.trim()) as FragmentRow | undefined
    return row ? toFragment(row) : null
  }

  all(): Fragment[] {
    return (this.db.prepare('SELECT id, folder_id, name, content FROM fragments').all() as unknown as FragmentRow[]).map(
      toFragment
    )
  }

  private checkName(name: string, selfId?: number): string {
    const clean = name.trim()
    if (!clean) throw new TreeError('조각 이름이 비었습니다')
    if (/[<>|\n]/.test(clean)) throw new TreeError('조각 이름에는 < > | 줄바꿈을 쓸 수 없습니다')
    const other = this.byName(clean)
    if (other && other.id !== selfId) throw new TreeError(`같은 이름의 조각이 이미 있습니다: ${clean}`)
    return clean
  }

  create(input: FragmentInput): Fragment {
    const name = this.checkName(input.name)
    if (input.folderId !== null && !this.tree.folder(input.folderId)) throw new TreeError('폴더를 찾을 수 없습니다')
    const now = Date.now()
    const res = this.db
      .prepare(
        'INSERT INTO fragments (folder_id, sort_key, name, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(input.folderId, this.tree.nextKey(input.folderId), name, input.content, now, now)
    return this.get(Number(res.lastInsertRowid))!
  }

  update(id: number, patch: Partial<Omit<FragmentInput, 'folderId'>>): Fragment {
    const cur = this.get(id)
    if (!cur) throw new TreeError('조각을 찾을 수 없습니다')
    const name = patch.name === undefined ? cur.name : this.checkName(patch.name, id)
    this.db
      .prepare('UPDATE fragments SET name = ?, content = ?, updated_at = ? WHERE id = ?')
      .run(name, patch.content ?? cur.content, Date.now(), id)
    return this.get(id)!
  }

  remove(id: number): void {
    const cur = this.get(id)
    if (!cur) return
    this.db.prepare('DELETE FROM fragments WHERE id = ?').run(id)
    this.tree.compact(cur.folderId)
  }

  /** Returns the current sequential index for `<*name>` and moves it forward. */
  advance(name: string): number {
    const row = this.db.prepare('SELECT id, seq_index FROM fragments WHERE lower(name) = lower(?)').get(name) as
      | { id: number; seq_index: number }
      | undefined
    if (!row) return 0
    this.db.prepare('UPDATE fragments SET seq_index = seq_index + 1 WHERE id = ?').run(row.id)
    return row.seq_index
  }

  resetSequence(id: number): void {
    this.db.prepare('UPDATE fragments SET seq_index = 0 WHERE id = ?').run(id)
  }
}
