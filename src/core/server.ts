import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { streamSSE } from 'hono/streaming'
import { serve, type ServerType } from '@hono/node-server'
import type { Core } from './core'
import { SCHEMA_VERSION } from './db'
import { readFile } from 'node:fs/promises'
import type { CoreEvent, HealthResponse, ImageSource } from '@shared/api'
import type { AppSettings } from '@shared/settings'
import { libraryRoutes } from './routes-library'
import { imageRoutes } from './routes-images'
import { sceneRoutes } from './routes-scenes'
import { galleryRoutes } from './routes-gallery'
import { promptRoutes } from './routes-prompt'
import { vibeRoutes } from './routes-vibes'
import { backupRoutes } from './routes-backup'
import { refRoutes } from './routes-refs'
import { fontRoutes } from './routes-fonts'
import { McpServer } from './mcp'
import { checkEaeFolders, importNais3, summarizeNais3 } from './import-nais3'
import type { Nais3ImportOptions } from '@shared/nais3-import'
import { snapshotWorkspace } from './workspace'

const IMAGE_SOURCES: ImageSource[] = ['basic', 'scene', 'upscale', 'external']

export const KEY_HEADER = 'x-babu-key'

function sameKey(given: string | undefined, expected: string): boolean {
  if (!given) return false
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Builds the HTTP API. Every route needs the per-launch key, so other local programs and
 * web pages cannot drive the app. The Host check blocks DNS rebinding.
 */
export function buildApp(core: Core, key: string, getPort: () => number, mcp?: McpServer): Hono {
  const app = new Hono()

  app.use('/api/*', async (c, next) => {
    const host = c.req.header('host')
    if (host !== `127.0.0.1:${getPort()}`) return c.text('bad host', 403)
    await next()
  })
  app.use(
    '/api/*',
    cors({ origin: '*', allowHeaders: [KEY_HEADER, 'content-type'], allowMethods: ['GET', 'PUT', 'POST', 'PATCH', 'DELETE'] })
  )
  app.use('/api/*', async (c, next) => {
    if (c.req.method === 'OPTIONS') return next()
    // EventSource cannot send headers, so the event stream accepts the key as a query parameter.
    const given = c.req.header(KEY_HEADER) ?? c.req.query('key')
    if (!sameKey(given, key)) return c.text('unauthorized', 401)
    await next()
  })

  app.get('/api/health', (c) =>
    c.json<HealthResponse>({ ok: true, version: core.version, schemaVersion: SCHEMA_VERSION })
  )

  app.get('/api/settings', (c) => c.json(core.settings.get()))
  app.put('/api/settings', async (c) => {
    const patch = (await c.req.json()) as Partial<AppSettings>
    const settings = core.settings.update(patch)
    core.events.emit({ type: 'settings', settings })
    return c.json(settings)
  })

  app.get('/api/account', (c) => c.json(core.account()))
  app.put('/api/account/token', async (c) => {
    const { token } = (await c.req.json()) as { token?: unknown }
    if (typeof token !== 'string' || !token.trim()) return c.json({ error: 'token is required' }, 400)
    core.tokens.write(token)
    // Reading the subscription right away also tells the user whether the token works.
    await core.refreshSubscription()
    return c.json(core.account())
  })
  app.get('/api/update', (c) => {
    const u = core.desktop?.updates
    return c.json(u ? u.state() : { supported: false, current: core.version, error: '이 환경에서는 업데이트할 수 없습니다' })
  })
  app.post('/api/update/check', async (c) => {
    const u = core.desktop?.updates
    if (!u) return c.json({ error: '이 환경에서는 업데이트할 수 없습니다' }, 400)
    await u.check()
    return c.json(u.state())
  })
  app.post('/api/update/install', (c) => {
    const u = core.desktop?.updates
    if (!u?.state().ready) return c.json({ error: '설치할 업데이트가 없습니다' }, 400)
    setTimeout(() => u.install(), 200)
    return c.json({ ok: true })
  })
  app.get('/api/mcp', (c) => (mcp ? c.json(mcp.state()) : c.json({ error: 'MCP를 쓸 수 없습니다' }, 400)))
  app.post('/api/mcp/regenerate-key', (c) => {
    if (!mcp) return c.json({ error: 'MCP를 쓸 수 없습니다' }, 400)
    const state = mcp.regenerateKey()
    core.events.emit({ type: 'mcp', state })
    return c.json(state)
  })

  app.post('/api/accounts', async (c) => {
    const b = (await c.req.json()) as { label?: unknown; token?: unknown }
    if (typeof b.token !== 'string' || !b.token.trim()) return c.json({ error: '토큰을 넣으세요' }, 400)
    try {
      core.tokens.add(typeof b.label === 'string' ? b.label : '', b.token)
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400)
    }
    await core.refreshSubscription()
    return c.json(core.account())
  })
  app.put('/api/accounts/:id', async (c) => {
    const b = (await c.req.json()) as { label?: unknown }
    if (typeof b.label === 'string') core.tokens.rename(c.req.param('id'), b.label)
    const account = core.account()
    core.events.emit({ type: 'account', account })
    return c.json(account)
  })
  app.post('/api/accounts/:id/activate', async (c) => {
    try {
      core.tokens.activate(c.req.param('id'))
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400)
    }
    await core.refreshSubscription()
    return c.json(core.account())
  })
  app.delete('/api/accounts/:id', (c) => {
    core.tokens.remove(c.req.param('id'))
    const account = core.account()
    core.events.emit({ type: 'account', account })
    return c.json(account)
  })
  app.post('/api/account/refresh', async (c) => {
    await core.refreshSubscription()
    return c.json(core.account())
  })

  app.get('/api/workspace/:key', (c) => c.json(core.workspaces.get(c.req.param('key'))))
  app.put('/api/workspace/:key', async (c) => {
    const key = c.req.param('key')
    const ws = core.workspaces.put(key, await c.req.json())
    core.events.emit({ type: 'workspace', key })
    return c.json(ws)
  })

  /** Generates from a workspace. The body carries the current state so a pending autosave cannot lag behind. */
  app.post('/api/generate', async (c) => {
    const body = (await c.req.json()) as { workspace?: unknown; key?: unknown; count?: unknown }
    const key = typeof body.key === 'string' ? body.key : 'main'
    const ws = body.workspace === undefined ? core.workspaces.get(key) : core.workspaces.put(key, body.workspace)
    const count = typeof body.count === 'number' ? body.count : 1
    try {
      const job = snapshotWorkspace(ws, core.characters, core.fragments, {}, core.refs, core.vibes)
      return c.json(await core.queue.enqueue(job.base, count, { source: 'basic', label: '메인', make: job.make }))
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400)
    }
  })
  app.get('/api/queue', (c) => c.json(core.queue.list()))
  app.post('/api/queue/cancel', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { jobId?: unknown }
    core.queue.cancel(typeof body.jobId === 'number' ? body.jobId : undefined)
    return c.json(core.queue.list())
  })
  app.post('/api/queue/:id/move', async (c) => {
    const b = (await c.req.json()) as { dir?: unknown }
    core.queue.move(Number(c.req.param('id')), b.dir === -1 ? -1 : 1)
    return c.json(core.queue.list())
  })
  app.post('/api/queue/:id/retry', async (c) => {
    try {
      return c.json(await core.queue.retry(Number(c.req.param('id'))))
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400)
    }
  })
  app.get('/api/queue/stats', (c) => c.json(core.queue.stats()))
  app.post('/api/queue/skip-break', (c) => {
    core.queue.skipBreak()
    return c.json({ ok: true })
  })
  app.post('/api/queue/clear', (c) => {
    core.queue.clearFinished()
    return c.json(core.queue.list())
  })

  app.get('/api/images', (c) => {
    const source = c.req.query('source') as ImageSource | undefined
    if (source !== undefined && !IMAGE_SOURCES.includes(source)) return c.json({ error: 'bad source' }, 400)
    const raw = Number(c.req.query('before'))
    const before = Number.isFinite(raw) && raw > 0 ? raw : undefined
    return c.json(source ? core.images.list(source, 200, before) : core.images.listAll(200, before))
  })
  // Only files recorded in the DB are served, never an arbitrary path.
  app.get('/api/images/:id/file', async (c) => {
    const rec = core.images.get(Number(c.req.param('id')))
    if (!rec) return c.text('not found', 404)
    try {
      const data = await readFile(rec.path)
      return c.body(data, 200, {
        'content-type': rec.path.toLowerCase().endsWith('.webp') ? 'image/webp' : 'image/png',
        'cache-control': 'private, max-age=31536000, immutable'
      })
    } catch {
      return c.text('file missing', 410)
    }
  })
  app.delete('/api/images/:id', (c) => {
    core.images.remove(Number(c.req.param('id')))
    return c.json({ ok: true })
  })
  app.delete('/api/account/token', (c) => {
    core.tokens.clear()
    const account = core.account()
    core.events.emit({ type: 'account', account })
    return c.json(account)
  })

  libraryRoutes(app, core)
  imageRoutes(app, core)
  sceneRoutes(app, core)
  const fileAllowed = galleryRoutes(app, core)
  refRoutes(app, core, fileAllowed)
  fontRoutes(app, core)
  promptRoutes(app, core)
  vibeRoutes(app, core, fileAllowed)
  backupRoutes(app, core)

  // NAIS3 / NAIS3 EAE backup import. The renderer sends the file's JSON.
  app.post('/api/import/nais3/preview', async (c) => {
    try {
      return c.json(summarizeNais3(core, await c.req.json()))
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400)
    }
  })
  /** Checks the EAE DB for scene preset folder names. Read-only. */
  app.post('/api/import/nais3/eae-check', async (c) => {
    const body = (await c.req.json()) as { data?: unknown; path?: unknown }
    try {
      return c.json(checkEaeFolders(body.data, typeof body.path === 'string' ? body.path : ''))
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400)
    }
  })
  app.post('/api/import/nais3', async (c) => {
    const body = (await c.req.json()) as { data?: unknown; options?: Partial<Nais3ImportOptions> }
    const o = body.options ?? {}
    const options: Nais3ImportOptions = {
      characters: o.characters !== false,
      fragments: o.fragments !== false,
      main: o.main === true,
      scenes: o.scenes !== false,
      references: o.references !== false,
      vibes: o.vibes !== false,
      eaeFolders: o.eaeFolders === true,
      eaeDbPath: typeof o.eaeDbPath === 'string' ? o.eaeDbPath : ''
    }
    try {
      return c.json(await importNais3(core, body.data, options))
    } catch (err) {
      return c.json({ error: `가져오기에 실패해 아무것도 바뀌지 않았습니다: ${(err as Error).message}` }, 400)
    }
  })

  app.get('/api/events', (c) =>
    streamSSE(c, async (stream) => {
      const queue: CoreEvent[] = []
      let wake: (() => void) | null = null
      const unsubscribe = core.events.subscribe((event) => {
        queue.push(event)
        wake?.()
      })
      stream.onAbort(unsubscribe)
      while (!stream.aborted) {
        const event = queue.shift()
        if (event) {
          await stream.writeSSE({ event: event.type, data: JSON.stringify(event) })
          continue
        }
        // Wake on the next event, or every 25 s to send a keep-alive comment.
        await new Promise<void>((resolve) => {
          wake = resolve
          setTimeout(resolve, 25_000)
        })
        wake = null
        if (queue.length === 0 && !stream.aborted) await stream.write(': ping\n\n')
      }
    })
  )

  app.onError((err, c) => c.json({ error: err.message }, 500))
  return app
}

export interface RunningServer {
  port: number
  key: string
  baseUrl: string
  close(): Promise<void>
}

/** Listens on a random free port on 127.0.0.1 only. */
export function startServer(core: Core): Promise<RunningServer> {
  const key = randomBytes(24).toString('base64url')
  let port = 0
  const mcp = new McpServer(core)
  const app = buildApp(core, key, () => port, mcp)
  return new Promise((resolve) => {
    const server: ServerType = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 }, (info) => {
      port = (info as AddressInfo).port
      resolve({
        port,
        key,
        baseUrl: `http://127.0.0.1:${port}`,
        close: async () => {
          await mcp.close()
          await new Promise<void>((done) => server.close(() => done()))
        }
      })
      void mcp.sync()
    })
  })
}
