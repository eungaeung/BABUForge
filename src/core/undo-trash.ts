import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, unlinkSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import type { ImagesRepo, RawImageRow } from './images-repo'

interface Held {
  /** Where the file was. */
  from: string
  /** Where it waits. */
  held: string
  rows: RawImageRow[]
}

export interface UndoTrashOptions {
  /** `<data>/undo-trash`. */
  dir: string
  images: ImagesRepo
  /** The real delete: recycle bin on the desktop. */
  trash: (path: string) => Promise<void>
  /** How long a delete can be undone. */
  holdMs?: number
  /** Called after files leave or come back. */
  onChange: () => void
}

/** Rename, or copy and remove when the file is on another drive. */
function moveFile(from: string, to: string): void {
  try {
    renameSync(from, to)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e
    copyFileSync(from, to)
    unlinkSync(from)
  }
}

/** A free path next to `path`: "a.png", then "a_2.png", "a_3.png", … */
function freePath(path: string): string {
  if (!existsSync(path)) return path
  const ext = extname(path)
  const stem = path.slice(0, path.length - ext.length)
  for (let i = 2; ; i++) {
    const p = `${stem}_${i}${ext}`
    if (!existsSync(p)) return p
  }
}

/**
 * Deletes that can be undone for a short while. Files move into `<data>/undo-trash/<batch>/` and
 * their history rows are kept in memory; when the time is up they go to the recycle bin. Files
 * still waiting when the app quits go to the recycle bin at the next start. Folders skip the wait
 * and go to the recycle bin at once (moving a large folder to another drive would be slow).
 */
export class UndoTrash {
  private readonly batches = new Map<string, { items: Held[]; timer: ReturnType<typeof setTimeout> }>()
  private seq = 0

  constructor(private readonly opts: UndoTrashOptions) {}

  /** Deletes the paths. Returns the batch to undo with, or null when nothing can be undone. */
  async hold(paths: string[]): Promise<{ batch: string | null; count: number }> {
    const batch = `${Date.now()}-${++this.seq}`
    const dir = join(this.opts.dir, batch)
    const items: Held[] = []
    let count = 0
    for (const [i, from] of paths.entries()) {
      if (!existsSync(from)) {
        // Already gone: drop the history row only.
        this.opts.images.takeRaw(from)
        count++
        continue
      }
      if (statSync(from).isDirectory()) {
        await this.opts.trash(from)
        count++
        continue
      }
      mkdirSync(dir, { recursive: true })
      const held = join(dir, `${i}_${basename(from)}`)
      moveFile(from, held)
      items.push({ from, held, rows: this.opts.images.takeRaw(from) })
      count++
    }
    if (count) this.opts.onChange()
    if (!items.length) return { batch: null, count }
    const timer = setTimeout(() => void this.flush(batch), this.opts.holdMs ?? 20_000)
    timer.unref?.()
    this.batches.set(batch, { items, timer })
    return { batch, count }
  }

  /** Puts a batch back. A file whose old name is taken comes back as "name_2". */
  restore(batch: string): number {
    const b = this.batches.get(batch)
    if (!b) return 0
    clearTimeout(b.timer)
    this.batches.delete(batch)
    let n = 0
    for (const item of b.items) {
      if (!existsSync(item.held)) continue
      mkdirSync(dirname(item.from), { recursive: true })
      const to = freePath(item.from)
      moveFile(item.held, to)
      this.opts.images.putRaw(item.rows, to)
      n++
    }
    rmSync(join(this.opts.dir, batch), { recursive: true, force: true })
    if (n) this.opts.onChange()
    return n
  }

  /** Sends a batch to the recycle bin; it can no longer be undone. */
  async flush(batch: string): Promise<void> {
    const b = this.batches.get(batch)
    if (!b) return
    clearTimeout(b.timer)
    this.batches.delete(batch)
    await this.trashDir(join(this.opts.dir, batch))
  }

  /** At start: whatever a previous run left waiting goes to the recycle bin. */
  async sweep(): Promise<void> {
    if (!existsSync(this.opts.dir)) return
    for (const name of readdirSync(this.opts.dir)) {
      if (!this.batches.has(name)) await this.trashDir(join(this.opts.dir, name))
    }
  }

  /** Stops the timers (app quit). Waiting files are handled by the next sweep. */
  close(): void {
    for (const b of this.batches.values()) clearTimeout(b.timer)
    this.batches.clear()
  }

  private async trashDir(dir: string): Promise<void> {
    if (!existsSync(dir)) return
    for (const f of readdirSync(dir)) {
      try {
        await this.opts.trash(join(dir, f))
      } catch {
        // Leave it for the next sweep.
      }
    }
    try {
      if (!readdirSync(dir).length) rmSync(dir, { recursive: true, force: true })
    } catch {
      // Ignore.
    }
  }
}
