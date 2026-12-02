import type { Hono } from 'hono'
import { existsSync } from 'node:fs'
import type { Core } from './core'
import { makeThumbnail } from './image-io'

/** Vibe transfer library: upload, edit, thumbnails. Encoding happens when generating. */
export function vibeRoutes(app: Hono, core: Core, fileAllowed: (path: string) => boolean): void {
  const fail = (err: unknown): { error: string } => ({ error: (err as Error).message })
  const changed = (): void => core.treeChanged('vibe')
  const ids = (v: unknown): number[] => (Array.isArray(v) ? v.filter((x): x is number => Number.isInteger(x)) : [])

  app.post('/api/vibes', async (c) => {
    const name = decodeURIComponent(c.req.header('x-file-name') ?? 'vibe.png')
    const folder = Number(c.req.header('x-folder-id'))
    try {
      const item = await core.vibes.create(Number.isInteger(folder) && folder > 0 ? folder : null, name.replace(/\.[^.]+$/, ''), new Uint8Array(await c.req.arrayBuffer()))
      changed()
      return c.json(item)
    } catch (err) {
      return c.json(fail(err), 400)
    }
  })

  /** "바이브로 추가" from an image the app knows or a file in the save folders. */
  app.post('/api/vibes/from-image', async (c) => {
    const b = (await c.req.json()) as { imageId?: unknown; path?: unknown }
    const path = Number.isInteger(b.imageId) ? core.images.get(b.imageId as number)?.path : typeof b.path === 'string' && fileAllowed(b.path) ? b.path : undefined
    if (!path || !existsSync(path)) return c.json({ error: '이미지를 찾을 수 없습니다' }, 404)
    try {
      const item = await core.vibes.createFromFile(null, path)
      changed()
      return c.json(item)
    } catch (err) {
      return c.json(fail(err), 400)
    }
  })

  app.post('/api/vibes/batch', async (c) => {
    const b = (await c.req.json()) as { ids?: unknown }
    return c.json(core.vibes.getMany(ids(b.ids)))
  })

  app.get('/api/vibes/:id', (c) => {
    const v = core.vibes.get(Number(c.req.param('id')))
    return v ? c.json(v) : c.json({ error: '바이브를 찾을 수 없습니다' }, 404)
  })

  app.put('/api/vibes/:id', async (c) => {
    const b = (await c.req.json()) as { name?: unknown; strength?: unknown; infoExtracted?: unknown }
    try {
      const v = core.vibes.update(Number(c.req.param('id')), {
        ...(typeof b.name === 'string' ? { name: b.name } : {}),
        ...(typeof b.strength === 'number' ? { strength: b.strength } : {}),
        ...(typeof b.infoExtracted === 'number' ? { infoExtracted: b.infoExtracted } : {})
      })
      changed()
      return c.json(v)
    } catch (err) {
      return c.json(fail(err), 400)
    }
  })

  app.delete('/api/vibes/:id', (c) => {
    core.changeTree('vibe', () => core.vibes.remove(Number(c.req.param('id'))))
    return c.json({ ok: true })
  })

  app.get('/api/vibes/:id/thumb', async (c) => {
    const path = core.vibes.imagePath(Number(c.req.param('id')))
    if (!path || !existsSync(path)) return c.text('not found', 404)
    const data = await makeThumbnail(path, Math.max(64, Math.min(1024, Number(c.req.query('w')) || 256)))
    if (!data) return c.text('unreadable', 415)
    return c.body(new Uint8Array(data), 200, { 'content-type': 'image/webp', 'cache-control': 'private, max-age=60' })
  })
}
