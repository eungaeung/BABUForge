import type { Hono } from 'hono'
import { readFile } from 'node:fs/promises'
import type { Core } from './core'
import { readImageText } from './image-io'
import { copyImageFile, saveImageFileAs } from './image-actions'
import { parseNaiMetadata } from '@shared/nai/metadata'

/** Image actions for the context menu, plus metadata reading. */
export function imageRoutes(app: Hono, core: Core): void {
  const record = (id: string | undefined) => core.images.get(Number(id))

  app.get('/api/images/:id/metadata', async (c) => {
    const rec = record(c.req.param('id'))
    if (!rec) return c.json({ error: '이미지를 찾을 수 없습니다' }, 404)
    // Saved without its generation data: the copy the app kept.
    const kept = core.images.storedMeta(rec.id)
    try {
      const fromFile = await readImageText(await readFile(rec.path))
      return c.json(parseNaiMetadata(kept && !fromFile['Comment'] ? kept : fromFile))
    } catch {
      if (kept) return c.json(parseNaiMetadata(kept))
      return c.json({ error: '파일을 읽지 못했습니다' }, 410)
    }
  })

  /** Metadata of a file dropped from outside. The body is the raw file. */
  app.post('/api/metadata/parse', async (c) => {
    const data = Buffer.from(await c.req.arrayBuffer())
    const meta = parseNaiMetadata(await readImageText(data))
    if (!meta.raw.Comment && !meta.raw.Description) return c.json({ error: '이 PNG에는 NovelAI 메타데이터가 없습니다' }, 400)
    return c.json(meta)
  })

  const desktopAction = (path: string, fn: (d: NonNullable<Core['desktop']>, file: string) => Promise<unknown> | unknown) =>
    app.post(path, async (c) => {
      const rec = record(c.req.param('id'))
      if (!rec) return c.json({ error: '이미지를 찾을 수 없습니다' }, 404)
      if (!core.desktop) return c.json({ error: '데스크톱 앱에서만 쓸 수 있습니다' }, 400)
      try {
        return c.json({ ok: true, result: (await fn(core.desktop, rec.path)) ?? null })
      } catch (err) {
        return c.json({ error: (err as Error).message }, 400)
      }
    })

  desktopAction('/api/images/:id/copy', copyImageFile)
  desktopAction('/api/images/:id/save-as', (d, f) => saveImageFileAs(core, d, f))
  desktopAction('/api/images/:id/reveal', (d, f) => d.reveal(f))

  /** Moves the file to the recycle bin and removes it from history. */
  app.post('/api/images/:id/trash', async (c) => {
    const rec = record(c.req.param('id'))
    if (!rec) return c.json({ error: '이미지를 찾을 수 없습니다' }, 404)
    const r = await core.undo.hold([rec.path])
    core.events.emit({ type: 'imageRemoved', id: rec.id })
    return c.json({ ok: true, ...(r.batch ? { undo: r.batch } : {}) })
  })

  app.post('/api/images/:id/favorite', async (c) => {
    const rec = record(c.req.param('id'))
    if (!rec) return c.json({ error: '이미지를 찾을 수 없습니다' }, 404)
    const body = (await c.req.json().catch(() => ({}))) as { favorite?: unknown }
    const fav = typeof body.favorite === 'boolean' ? body.favorite : !rec.favorite
    const updated = core.images.setFavorite(rec.id, fav)
    if (updated) core.events.emit({ type: 'imageUpdated', image: updated })
    return c.json(updated)
  })
}
