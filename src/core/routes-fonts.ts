import type { Hono } from 'hono'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import type { Core } from './core'
import { writeUnique } from './storage'

const EXTENSIONS = ['.ttf', '.otf', '.woff', '.woff2']
const MAX_BYTES = 60 * 1024 * 1024

/** First bytes of TrueType, OpenType, WOFF and WOFF2 files. */
function isFont(data: Uint8Array): boolean {
  const tag = Buffer.from(data.subarray(0, 4)).toString('latin1')
  return ['\x00\x01\x00\x00', 'true', 'OTTO', 'wOFF', 'wOF2'].includes(tag)
}

/** Fonts the user added for the paint editor's text tool, kept in `<data>/fonts`. */
export function fontRoutes(app: Hono, core: Core): void {
  const dir = join(core.dataDir, 'fonts')
  const list = (): string[] => (existsSync(dir) ? readdirSync(dir).filter((f) => EXTENSIONS.includes(extname(f).toLowerCase())) : [])

  app.get('/api/fonts', (c) => c.json(list().sort((a, b) => a.localeCompare(b, 'ko'))))

  app.post('/api/fonts', async (c) => {
    const name = basename(decodeURIComponent(c.req.header('x-file-name') ?? '')).replace(/[<>:"/\\|?*']/g, '_')
    const ext = extname(name).toLowerCase()
    const data = new Uint8Array(await c.req.arrayBuffer())
    if (!EXTENSIONS.includes(ext) || !isFont(data)) return c.json({ error: '글꼴 파일(TTF, OTF, WOFF, WOFF2)이 아닙니다' }, 400)
    if (data.length > MAX_BYTES) return c.json({ error: '글꼴 파일이 너무 큽니다 (최대 60MB)' }, 400)
    mkdirSync(dir, { recursive: true })
    return c.json({ file: basename(writeUnique(dir, basename(name, extname(name)), ext, data)) })
  })

  // Only names from the list are used, so a request cannot reach other files.
  app.get('/api/fonts/:file', (c) => {
    const file = list().find((f) => f === c.req.param('file'))
    if (!file) return c.text('not found', 404)
    return c.body(new Uint8Array(readFileSync(join(dir, file))), 200, { 'content-type': 'application/octet-stream' })
  })

  app.delete('/api/fonts/:file', (c) => {
    const file = list().find((f) => f === c.req.param('file'))
    if (file) rmSync(join(dir, file), { force: true })
    return c.json({ ok: true })
  })
}
