import type { Hono } from 'hono'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { Core } from './core'
import { imageSize, makeThumbnail } from './image-io'
import { sanitizeRefSettings } from '@shared/references'

/** References, character links, scene-only references, I2I sources and inpainting masks. */
export function refRoutes(app: Hono, core: Core, fileAllowed: (path: string) => boolean = (p) => core.images.byPath(p) !== null): void {
  const refsDir = join(core.dataDir, 'refs')
  const masksDir = join(core.dataDir, 'masks')
  const inside = (p: string, dir: string): boolean => resolve(p).toLowerCase().startsWith(resolve(dir).toLowerCase())
  const fail = (err: unknown): { error: string } => ({ error: (err as Error).message })
  const changed = (): void => core.treeChanged('reference')

  const thumbOf = async (path: string, w: number): Promise<Uint8Array> => {
    const data = await makeThumbnail(path, w)
    return data ? new Uint8Array(data) : new Uint8Array(readFileSync(path))
  }

  app.post('/api/refs', async (c) => {
    const name = decodeURIComponent(c.req.header('x-file-name') ?? 'reference.png')
    const folder = Number(c.req.header('x-folder-id'))
    try {
      const item = core.refs.create(Number.isInteger(folder) && folder > 0 ? folder : null, name.replace(/\.[^.]+$/, ''), new Uint8Array(await c.req.arrayBuffer()), name)
      changed()
      return c.json(item)
    } catch (err) {
      return c.json(fail(err), 400)
    }
  })

  /** "레퍼런스 추가" from an image the app knows (copied into the reference folder). */
  app.post('/api/refs/from-image', async (c) => {
    const b = (await c.req.json()) as { imageId?: unknown; path?: unknown }
    const path = Number.isInteger(b.imageId) ? core.images.get(b.imageId as number)?.path : typeof b.path === 'string' ? b.path : undefined
    if (!path || (!fileAllowed(path) && !Number.isInteger(b.imageId))) return c.json({ error: '이미지를 찾을 수 없습니다' }, 404)
    try {
      const item = core.refs.createFromFile(null, path, path.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, ''))
      changed()
      return c.json(item)
    } catch (err) {
      return c.json(fail(err), 400)
    }
  })

  app.get('/api/refs/links', (c) => c.json(core.refs.allLinks()))
  app.post('/api/refs/batch', async (c) => {
    const b = (await c.req.json()) as { ids?: unknown }
    return c.json(core.refs.getMany(Array.isArray(b.ids) ? b.ids.filter((x): x is number => Number.isInteger(x)) : []))
  })

  app.get('/api/refs/:id', (c) => {
    const item = core.refs.get(Number(c.req.param('id')))
    return item ? c.json(item) : c.json({ error: 'not found' }, 404)
  })

  app.put('/api/refs/:id', async (c) => {
    const b = (await c.req.json()) as { name?: unknown; settings?: unknown }
    try {
      const item = core.refs.update(Number(c.req.param('id')), {
        ...(typeof b.name === 'string' ? { name: b.name } : {}),
        ...(b.settings ? { settings: sanitizeRefSettings({ ...core.refs.get(Number(c.req.param('id')))?.settings, ...(b.settings as object) }) } : {})
      })
      changed()
      return c.json(item)
    } catch (err) {
      return c.json(fail(err), 400)
    }
  })

  app.delete('/api/refs/:id', (c) => {
    core.refs.remove(Number(c.req.param('id')))
    changed()
    return c.json({ ok: true })
  })

  app.get('/api/refs/:id/thumb', async (c) => {
    const path = core.refs.imagePath(Number(c.req.param('id')))
    if (!path || !existsSync(path)) return c.text('not found', 404)
    const data = await thumbOf(path, Math.max(64, Math.min(1024, Number(c.req.query('w')) || 256)))
    return c.body(data as Uint8Array<ArrayBuffer>, 200, { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=600' })
  })

  // Character pictures.
  const characterChanged = (): void => core.treeChanged('character')
  app.post('/api/characters/:id/image', async (c) => {
    const id = Number(c.req.param('id'))
    try {
      if ((c.req.header('content-type') ?? '').includes('application/json')) {
        const b = (await c.req.json()) as { imageId?: unknown; path?: unknown }
        const path = Number.isInteger(b.imageId) ? core.images.get(b.imageId as number)?.path : typeof b.path === 'string' && fileAllowed(b.path) ? b.path : undefined
        if (!path || !existsSync(path)) return c.json({ error: '이미지를 찾을 수 없습니다' }, 404)
        await core.characters.setImage(id, readFileSync(path))
      } else {
        await core.characters.setImage(id, new Uint8Array(await c.req.arrayBuffer()))
      }
      characterChanged()
      return c.json({ ok: true })
    } catch (err) {
      return c.json(fail(err), 400)
    }
  })
  app.delete('/api/characters/:id/image', (c) => {
    core.characters.clearImage(Number(c.req.param('id')))
    characterChanged()
    return c.json({ ok: true })
  })
  app.get('/api/characters/:id/thumb', async (c) => {
    const path = core.characters.imagePath(Number(c.req.param('id')))
    if (!path || !existsSync(path)) return c.text('not found', 404)
    const data = await thumbOf(path, Math.max(32, Math.min(512, Number(c.req.query('w')) || 128)))
    return c.body(data as Uint8Array<ArrayBuffer>, 200, { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=600' })
  })

  app.get('/api/characters/:id/refs', (c) => c.json(core.refs.linksOf(Number(c.req.param('id')))))
  app.put('/api/characters/:id/refs', async (c) => {
    const b = (await c.req.json()) as { refIds?: unknown }
    const ids = Array.isArray(b.refIds) ? b.refIds.filter((x): x is number => Number.isInteger(x)) : []
    const out = core.refs.setLinks(Number(c.req.param('id')), ids)
    changed()
    return c.json(out)
  })

  /** A scene-only reference image: stored with the app, not listed in the reference library. */
  app.post('/api/refs/scene-image', async (c) => {
    const name = decodeURIComponent(c.req.header('x-file-name') ?? 'reference.png')
    return c.json({ imagePath: core.refs.storeImage(new Uint8Array(await c.req.arrayBuffer()), name, 'scene') })
  })

  /** Thumbnails of files the app keeps (scene-only references, masks, I2I sources it knows). */
  app.get('/api/app-file/thumb', async (c) => {
    const path = c.req.query('path') ?? ''
    const ok = inside(path, refsDir) || inside(path, masksDir) || fileAllowed(path)
    if (!ok || !existsSync(path)) return c.text('not found', 404)
    const data = await thumbOf(path, Math.max(64, Math.min(1024, Number(c.req.query('w')) || 256)))
    return c.body(data as Uint8Array<ArrayBuffer>, 200, { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=60' })
  })

  /** I2I: picks a library image as the source and reports its size. */
  app.post('/api/sources/from-image', async (c) => {
    const b = (await c.req.json()) as { imageId?: unknown; path?: unknown }
    const path = Number.isInteger(b.imageId) ? core.images.get(b.imageId as number)?.path : typeof b.path === 'string' && fileAllowed(b.path) ? b.path : undefined
    if (!path || !existsSync(path)) return c.json({ error: '이미지를 찾을 수 없습니다' }, 404)
    return c.json({ path, ...(await imageSize(readFileSync(path))) })
  })

  /** Stores an inpainting mask painted in the app (PNG, white = regenerate). */
  app.post('/api/masks', async (c) => {
    mkdirSync(masksDir, { recursive: true })
    const path = join(masksDir, `${randomUUID()}.png`)
    writeFileSync(path, new Uint8Array(await c.req.arrayBuffer()))
    return c.json({ path })
  })

}
