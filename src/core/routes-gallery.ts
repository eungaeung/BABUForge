import type { Hono } from 'hono'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import JSZip from 'jszip'
import type { Core } from './core'
import { datedName, writeUnique } from './storage'
import { EXT, encodeImage, formatOf, imageSize, makeThumbnail, readImageText } from './image-io'
import { copyImageFile, saveImageFileAs } from './image-actions'
import sharp from 'sharp'
import { augmentImage, upscaleImage } from './nai/client'
import { directorCost } from '@shared/nai/cost'
import { DIRECTOR_TOOLS, EMOTIONS } from '@shared/director'
import { imagesInFolder, sanitizeEditorOptions } from './editor'
import { parseNaiMetadata } from '@shared/nai/metadata'
import type { FsEntry, FsListing, FsRoot, FsTreeNode, ImageRecord, ImageSource, LibraryQuery } from '@shared/api'
import type { EditorOptions } from '@shared/editor'

const SOURCES: ImageSource[] = ['basic', 'scene', 'upscale', 'external', 'edited']
const IMAGE_EXT = new Set(['.png', '.webp', '.jpg', '.jpeg'])
const MIME: Record<string, string> = { '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' }

/**
 * Library mode is a file explorer over the app's save folders, plus a search over every image the
 * app knows. Editor mode runs post-processing on files. Paths are only accepted inside the save
 * folders (or files the library already knows), so the API cannot be used to read other files.
 */
/** Returns the check for files the app may read (save folders, library files, Editor inputs). */
export function galleryRoutes(app: Hono, core: Core): (path: string) => boolean {
  const ids = (v: unknown): number[] => (Array.isArray(v) ? v.filter((x): x is number => Number.isInteger(x)) : [])
  const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

  /** Main folders (built-in + added; one is the save target), then the scene and external roots. */
  const roots = (): FsRoot[] => {
    const s = core.settings.get()
    const target = core.saveDir('basic')
    const builtIn = core.defaultMainDir()
    const mains = [builtIn, ...s.mainFolders.filter((p) => norm(p) !== norm(builtIn))]
    if (!mains.some((p) => norm(p) === norm(target))) mains.push(target)
    const list: FsRoot[] = mains.map((p) => ({
      kind: 'main',
      label: norm(p) === norm(builtIn) ? '메인 기본 폴더' : (p.split(/[\\/]/).filter(Boolean).pop() ?? p),
      path: p,
      exists: existsSync(p),
      saveTarget: norm(p) === norm(target),
      builtIn: norm(p) === norm(builtIn)
    }))
    list.push({ kind: 'scene', label: '씬 저장 폴더', path: core.sceneRoot(), exists: existsSync(core.sceneRoot()) })
    list.push({ kind: 'external', label: '외부 이미지', path: core.externalDir(), exists: existsSync(core.externalDir()) })
    return list
  }

  const norm = (p: string): string => resolve(p).toLowerCase()
  /** Files the user handed to the Editor (picked or dropped) may be previewed too. */
  const editorFiles = new Set<string>()
  /** A path inside one of the save folders, a file the library knows, or an Editor input. */
  const allowed = (p: string): boolean => {
    if (!p) return false
    const n = norm(p)
    if (editorFiles.has(n)) return true
    if (roots().some((r) => n === norm(r.path) || n.startsWith(norm(r.path) + '\\') || n.startsWith(norm(r.path) + '/'))) return true
    return core.images.byPath(p) !== null
  }

  // Editor job results may be shown and opened again, wherever they were written.
  core.events.subscribe((e) => {
    if (e.type === 'editor') for (const j of e.status.jobs) if (j.outputPath) editorFiles.add(norm(j.outputPath))
  })

  /** The library record for a file, created on demand (e.g. when a plain file is favorited). */
  const ensureRecord = async (path: string): Promise<ImageRecord> => {
    const known = core.images.byPath(path)
    if (known) return known
    const data = readFileSync(path)
    const meta = parseNaiMetadata(await readImageText(data))
    const size = await imageSize(data)
    const sceneRow = core.db.prepare('SELECT id FROM scenes WHERE lower(dir) = lower(?)').get(dirname(path)) as { id: number } | undefined
    const inBasic = norm(path).startsWith(norm(core.saveDir('basic')))
    return core.images.insert({
      path,
      source: sceneRow ? 'scene' : inBasic ? 'basic' : 'external',
      createdAt: Math.round(statSync(path).mtimeMs),
      model: meta.model ?? null,
      seed: meta.seed ?? null,
      width: size.width,
      height: size.height,
      params: null,
      sceneId: sceneRow?.id ?? null
    })
  }

  // ---------- search over known images ----------
  app.get('/api/library', (c) => {
    const q = c.req.query()
    const sources = (q.sources ?? '').split(',').filter((s): s is ImageSource => SOURCES.includes(s as ImageSource))
    const characters = (q.characters ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 200)
    const f: LibraryQuery = {
      ...(sources.length ? { sources } : {}),
      ...(q.favorite === '1' ? { favorite: true } : {}),
      ...(Number(q.since) > 0 ? { since: Number(q.since) } : {}),
      ...(q.model ? { model: q.model } : {}),
      ...(q.text ? { text: q.text } : {}),
      ...(q.shape === 'portrait' || q.shape === 'landscape' || q.shape === 'square' ? { shape: q.shape } : {}),
      ...(characters.length ? { characters } : {}),
      ...(q.charactersAll === '1' ? { charactersAll: true } : {}),
      order: q.order === 'oldest' ? 'oldest' : 'newest',
      limit: Number(q.limit) || 120,
      offset: Number(q.offset) || 0
    }
    return c.json(core.images.query(f, core.characters.getMany(characters)))
  })
  app.get('/api/library/models', (c) => c.json(core.images.models()))

  // ---------- folder browsing ----------
  app.get('/api/fs/roots', (c) => c.json(roots()))

  /**
   * What one folder holds directly, cached by the folder's modification time (it changes when
   * an entry is added, removed or renamed directly inside it).
   */
  const dirCache = new Map<string, { mtime: number; images: number; dirs: string[] }>()
  const scanDir = async (dir: string): Promise<{ images: number; dirs: string[] }> => {
    let mtime: number
    try {
      mtime = (await stat(dir)).mtimeMs
    } catch {
      return { images: 0, dirs: [] }
    }
    const hit = dirCache.get(dir)
    if (hit && hit.mtime === mtime) return hit
    let images = 0
    const dirs: string[] = []
    try {
      // File types come with the listing, so there is no stat per entry.
      for (const e of await readdir(dir, { withFileTypes: true })) {
        const p = join(dir, e.name)
        if (e.isDirectory()) dirs.push(p)
        else if (e.isFile()) {
          if (IMAGE_EXT.has(extname(e.name).toLowerCase())) images++
        } else if (e.isSymbolicLink() && (await stat(p).catch(() => null))?.isDirectory()) dirs.push(p)
      }
    } catch {
      // Unreadable folder.
    }
    const entry = { mtime, images, dirs: dirs.sort((a, b) => a.localeCompare(b, 'ko', { numeric: true })) }
    dirCache.set(dir, entry)
    return entry
  }

  /** Image count of a folder including everything below it (stops at 20 levels). */
  const countImages = async (dir: string, depth = 0): Promise<number> => {
    if (depth > 20) return 0
    const { images, dirs } = await scanDir(dir)
    let n = images
    for (const d of dirs) n += await countImages(d, depth + 1)
    return n
  }

  /** Subfolders of a folder for the tree, each with its total image count. */
  app.get('/api/fs/tree', async (c) => {
    const path = c.req.query('path') ?? ''
    if (!allowed(path) || !existsSync(path)) return c.json({ error: '열 수 없는 폴더입니다' }, 400)
    const top = await scanDir(path)
    const nodes: FsTreeNode[] = []
    let count = top.images
    for (const p of top.dirs) {
      const n = await countImages(p)
      count += n
      nodes.push({ name: basename(p), path: p, count: n, hasChildren: (await scanDir(p)).dirs.length > 0 })
    }
    return c.json({ count, nodes })
  })

  /** Add / remove a Main folder, or make one the save target for new Main images. */
  app.post('/api/fs/main-folders', async (c) => {
    const b = (await c.req.json()) as { action?: unknown; path?: unknown }
    const path = typeof b.path === 'string' ? resolve(b.path) : ''
    if (!path) return c.json({ error: '폴더 경로가 없습니다' }, 400)
    const s = core.settings.get()
    const builtIn = core.defaultMainDir()
    if (b.action === 'add') {
      mkdirSync(path, { recursive: true })
      core.settings.update({ mainFolders: [...s.mainFolders.filter((p) => norm(p) !== norm(path)), path] })
    } else if (b.action === 'remove') {
      if (norm(path) === norm(builtIn)) return c.json({ error: '기본 폴더는 목록에서 뺄 수 없습니다' }, 400)
      const wasTarget = norm(core.saveDir('basic')) === norm(path)
      core.settings.update({
        mainFolders: s.mainFolders.filter((p) => norm(p) !== norm(path)),
        ...(wasTarget ? { basicSaveDir: '' } : {})
      })
    } else if (b.action === 'target') {
      if (!roots().some((r) => r.kind === 'main' && norm(r.path) === norm(path))) return c.json({ error: '메인 폴더 목록에 없는 폴더입니다' }, 400)
      core.settings.update({ basicSaveDir: norm(path) === norm(builtIn) ? '' : path })
    } else return c.json({ error: 'bad action' }, 400)
    core.events.emit({ type: 'settings', settings: core.settings.get() })
    return c.json(roots())
  })

  const missingRoot = (path: string): boolean => !existsSync(path) && roots().some((r) => norm(r.path) === norm(path))

  app.get('/api/fs/list', async (c) => {
    const path = c.req.query('path') ?? ''
    // Save folders are made with the first image. Until then they are empty, not an error.
    if (missingRoot(path)) return c.json<FsListing>({ path, parent: null, dirs: [], files: [] })
    if (!allowed(path) || !existsSync(path)) return c.json({ error: '열 수 없는 폴더입니다' }, 400)
    const entries = (await readdir(path, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }))
    const dirs = entries.filter((e) => e.isDirectory()).map((e) => ({ name: e.name, path: join(path, e.name) }))
    const images = entries.filter((e) => !e.isDirectory() && IMAGE_EXT.has(extname(e.name).toLowerCase())).map((e) => join(path, e.name))
    // Stats run in parallel off the main thread; library records come in one query.
    const stats = await Promise.all(images.map((p) => stat(p).catch(() => null)))
    const records = core.images.byPaths(images)
    const files: FsEntry[] = []
    images.forEach((p, i) => {
      const st = stats[i]
      if (st?.isFile()) files.push({ path: p, name: basename(p), size: st.size, mtime: Math.round(st.mtimeMs), record: records.get(norm(p)) ?? null })
    })
    const listing: FsListing = { path, parent: roots().some((r) => norm(r.path) === norm(path)) ? null : dirname(path), dirs, files }
    return c.json(listing)
  })

  /** Thumbnails being made, so one requested twice at once is made once. */
  const making = new Map<string, Promise<Buffer | null>>()

  /** Thumbnail of a file by path, cached on disk by path, modification time and size. */
  const thumb = async (path: string, w: number, h: number): Promise<{ data: Uint8Array; type: string }> => {
    const st = await stat(path)
    const key = createHash('sha1').update(`${norm(path)}|${st.mtimeMs}|${w}|${h}`).digest('hex')
    const cache = join(core.dataDir, 'thumbs', `${key}.webp`)
    const cached = await readFile(cache).catch(() => null)
    if (cached) return { data: new Uint8Array(cached), type: 'image/webp' }
    let job = making.get(key)
    if (!job) {
      job = makeThumbnail(path, w, h).finally(() => making.delete(key))
      making.set(key, job)
    }
    const data = await job
    if (data) {
      mkdirSync(join(core.dataDir, 'thumbs'), { recursive: true })
      await writeFile(cache, data).catch(() => undefined)
      return { data: new Uint8Array(data), type: 'image/webp' }
    }
    return { data: new Uint8Array(await readFile(path)), type: MIME[extname(path).toLowerCase()] ?? 'image/png' }
  }

  app.get('/api/images/:id/thumb', async (c) => {
    const rec = core.images.get(Number(c.req.param('id')))
    if (!rec) return c.text('not found', 404)
    if (!existsSync(rec.path)) return c.text('file missing', 410)
    const { data, type } = await thumb(rec.path, Math.max(64, Math.min(1600, Number(c.req.query('w')) || 320)), Math.max(0, Math.min(2400, Number(c.req.query('h')) || 0)))
    return c.body(data as Uint8Array<ArrayBuffer>, 200, { 'content-type': type, 'cache-control': 'private, max-age=600' })
  })

  app.get('/api/fs/thumb', async (c) => {
    const path = c.req.query('path') ?? ''
    if (!allowed(path) || !existsSync(path)) return c.text('not found', 404)
    const { data, type } = await thumb(path, Math.max(64, Math.min(1600, Number(c.req.query('w')) || 320)), Math.max(0, Math.min(2400, Number(c.req.query('h')) || 0)))
    return c.body(data as Uint8Array<ArrayBuffer>, 200, { 'content-type': type, 'cache-control': 'private, max-age=600' })
  })

  app.get('/api/fs/file', (c) => {
    const path = c.req.query('path') ?? ''
    if (!allowed(path) || !existsSync(path)) return c.text('not found', 404)
    return c.body(readFileSync(path) as Uint8Array<ArrayBuffer>, 200, { 'content-type': MIME[extname(path).toLowerCase()] ?? 'image/png' })
  })

  /** Actions on files by path: favorite (adds the file to the library if needed), trash, reveal, metadata. */
  // ---- file organizing (outside the scene folders, which the scene tree manages) ----
  const inScenes = (p: string): boolean => {
    const n = norm(p)
    const root = norm(core.sceneRoot())
    return n === root || n.startsWith(root + '\\') || n.startsWith(root + '/')
  }
  const isRoot = (p: string): boolean => roots().some((r) => norm(r.path) === norm(p))
  const cleanName = (name: unknown): string | null => {
    if (typeof name !== 'string') return null
    const n = name.trim().replace(/[. ]+$/, '')
    return n && !/[<>:"/\\|?*\u0000-\u001f]/.test(n) && n !== '.' && n !== '..' ? n.slice(0, 120) : null
  }
  /** A free name in `dir`: "name", "name (2)", … */
  const freeName = (dir: string, name: string): string => {
    if (!existsSync(join(dir, name))) return join(dir, name)
    const dot = name.lastIndexOf('.')
    const [stem, ext] = dot > 0 && !statSync(join(dir, name)).isDirectory() ? [name.slice(0, dot), name.slice(dot)] : [name, '']
    for (let i = 2; ; i++) if (!existsSync(join(dir, `${stem} (${i})${ext}`))) return join(dir, `${stem} (${i})${ext}`)
  }
  const guard = (p: string): string | null =>
    !allowed(p) || !existsSync(p) ? '찾을 수 없는 경로입니다' : inScenes(p) ? '씬 폴더는 씬 화면에서 정리하세요 (프리셋·씬 폴더와 연결되어 있습니다)' : null

  app.post('/api/fs/mkdir', async (c) => {
    const b = (await c.req.json()) as { parent?: unknown; name?: unknown }
    const parent = typeof b.parent === 'string' ? b.parent : ''
    const name = cleanName(b.name)
    // A save folder that does not exist yet is shown as empty, so a folder can be made in it.
    if (missingRoot(parent) && name && !inScenes(parent)) mkdirSync(parent, { recursive: true })
    const bad = guard(parent)
    if (bad) return c.json({ error: bad }, 400)
    if (!name) return c.json({ error: '폴더 이름에 쓸 수 없는 글자가 있습니다' }, 400)
    if (existsSync(join(parent, name))) return c.json({ error: '같은 이름이 이미 있습니다' }, 400)
    mkdirSync(join(parent, name))
    return c.json({ path: join(parent, name) })
  })

  app.post('/api/fs/rename', async (c) => {
    const b = (await c.req.json()) as { path?: unknown; name?: unknown }
    const from = typeof b.path === 'string' ? b.path : ''
    const name = cleanName(b.name)
    const bad = guard(from)
    if (bad) return c.json({ error: bad }, 400)
    if (isRoot(from)) return c.json({ error: '저장 폴더 자체는 이름을 바꿀 수 없습니다' }, 400)
    if (!name) return c.json({ error: '이름에 쓸 수 없는 글자가 있습니다' }, 400)
    const isFile = statSync(from).isFile()
    // A file keeps its extension when the new name has none.
    const finalName = isFile && !/\.[^.]+$/.test(name) ? name + extname(from) : name
    const to = join(dirname(from), finalName)
    if (norm(to) !== norm(from) && existsSync(to)) return c.json({ error: '같은 이름이 이미 있습니다' }, 400)
    renameSync(from, to)
    core.images.relocate(from, to)
    core.events.emit({ type: 'imagesChanged' })
    return c.json({ path: to })
  })

  app.post('/api/fs/move', async (c) => {
    const b = (await c.req.json()) as { paths?: unknown; target?: unknown }
    const target = typeof b.target === 'string' ? b.target : ''
    const bad = guard(target)
    if (bad) return c.json({ error: bad }, 400)
    if (!statSync(target).isDirectory()) return c.json({ error: '옮길 곳은 폴더여야 합니다' }, 400)
    const moves: { from: string; to: string }[] = []
    const skipped: string[] = []
    for (const p of strs(b.paths)) {
      const why = guard(p)
      if (why || isRoot(p) || norm(dirname(p)) === norm(target)) {
        if (why) skipped.push(why)
        continue
      }
      // A folder cannot go inside itself.
      if (norm(target).startsWith(norm(p) + '\\') || norm(target) === norm(p)) continue
      const to = freeName(target, p.split(/[\\/]/).pop()!)
      renameSync(p, to)
      core.images.relocate(p, to)
      moves.push({ from: p, to })
    }
    if (moves.length) core.events.emit({ type: 'imagesChanged' })
    return c.json({ moved: moves.length, moves, ...(skipped.length ? { note: skipped[0] } : {}) })
  })

  /** Undoes a move: each item goes back where it was ("name_2" when that name is taken now). */
  app.post('/api/fs/move-back', async (c) => {
    const b = (await c.req.json()) as { moves?: unknown }
    const list = Array.isArray(b.moves) ? (b.moves as { from?: unknown; to?: unknown }[]) : []
    let n = 0
    for (const m of list) {
      if (typeof m?.from !== 'string' || typeof m.to !== 'string') continue
      if (guard(m.to) || guard(dirname(m.from)) || !existsSync(m.to)) continue
      const back = existsSync(m.from) ? freeName(dirname(m.from), basename(m.from)) : m.from
      renameSync(m.to, back)
      core.images.relocate(m.to, back)
      n++
    }
    if (n) core.events.emit({ type: 'imagesChanged' })
    return c.json({ moved: n })
  })

  /** Undoes a recent delete while it is still waiting (see UndoTrash). */
  app.post('/api/undo-trash/:batch', (c) => c.json({ restored: core.undo.restore(c.req.param('batch')) }))

  app.post('/api/fs/action', async (c) => {
    const b = (await c.req.json()) as { paths?: unknown; action?: unknown }
    const paths = strs(b.paths).filter((p) => allowed(p) && existsSync(p))
    let n = 0
    if (b.action === 'favorite' || b.action === 'unfavorite') {
      for (const p of paths) {
        const rec = b.action === 'favorite' ? await ensureRecord(p) : core.images.byPath(p)
        if (rec) {
          core.images.setFavorite(rec.id, b.action === 'favorite')
          n++
        }
      }
    } else if (b.action === 'trash') {
      const r = await core.undo.hold(paths)
      return c.json({ count: r.count, ...(r.batch ? { undo: r.batch } : {}) })
    } else if (b.action === 'copy' || b.action === 'save-as') {
      if (!paths[0]) return c.json({ error: '파일을 찾을 수 없습니다' }, 404)
      if (!core.desktop) return c.json({ error: '데스크톱 앱에서만 쓸 수 있습니다' }, 400)
      try {
        if (b.action === 'copy') await copyImageFile(core.desktop, paths[0])
        else await saveImageFileAs(core, core.desktop, paths[0])
      } catch (err) {
        return c.json({ error: (err as Error).message }, 400)
      }
      return c.json({ count: 1 })
    } else if (b.action === 'reveal') {
      if (paths[0] && core.desktop) core.desktop.reveal(paths[0])
      n = paths.length ? 1 : 0
    } else if (b.action === 'open-folder') {
      const p = strs(b.paths)[0]
      if (p && allowed(p) && core.desktop) await core.desktop.openFolder(p)
    } else return c.json({ error: 'bad action' }, 400)
    core.events.emit({ type: 'imagesChanged' })
    return c.json({ count: n })
  })

  app.post('/api/fs/metadata', async (c) => {
    const b = (await c.req.json()) as { path?: unknown }
    const path = typeof b.path === 'string' ? b.path : ''
    if (!allowed(path) || !existsSync(path)) return c.json({ error: '파일을 찾을 수 없습니다' }, 404)
    const fromFile = await readImageText(readFileSync(path))
    const known = fromFile['Comment'] ? null : core.images.byPath(path)
    const kept = known ? core.images.storedMeta(known.id) : null
    return c.json(parseNaiMetadata(kept ?? fromFile))
  })

  /** An image dropped from outside: copied into the external folder and added to the library. */
  app.post('/api/library/add', async (c) => {
    const name = decodeURIComponent(c.req.header('x-file-name') ?? 'image.png')
    const ext = (name.match(/\.(png|webp|jpe?g)$/i)?.[0] ?? '').toLowerCase()
    if (!ext) return c.json({ error: 'PNG, WebP, JPEG 파일만 넣을 수 있습니다' }, 400)
    const data = Buffer.from(await c.req.arrayBuffer())
    const meta = parseNaiMetadata(await readImageText(data))
    const size = await imageSize(data)
    const { folder } = datedName(new Date(), 0)
    const stem = name.slice(0, -ext.length).replace(/[<>:"/\\|?*]/g, '_') || 'image'
    const path = writeUnique(join(core.externalDir(), folder), stem, ext, data)
    const rec = core.images.insert({
      path,
      source: 'external',
      createdAt: Date.now(),
      model: meta.model ?? null,
      seed: meta.seed ?? null,
      width: meta.width ?? size.width,
      height: meta.height ?? size.height,
      params: null
    })
    core.events.emit({ type: 'image', image: rec })
    return c.json(rec)
  })

  /** Files as one zip, named 001, 002… in the order given. Metadata follows the export setting. */
  app.post('/api/library/zip', async (c) => {
    const b = (await c.req.json()) as { ids?: unknown; paths?: unknown }
    if (!core.desktop) return c.json({ error: '데스크톱 앱에서만 쓸 수 있습니다' }, 400)
    const list = [
      ...ids(b.ids)
        .map((id) => core.images.get(id)?.path)
        .filter((p): p is string => !!p),
      ...strs(b.paths).filter(allowed)
    ].filter((p) => existsSync(p))
    if (!list.length) return c.json({ error: '담을 이미지가 없습니다' }, 400)
    const keep = core.settings.get().exportKeepMeta
    const zip = new JSZip()
    const pad = Math.max(3, String(list.length).length)
    for (const [i, p] of list.entries()) {
      const raw = readFileSync(p)
      const fmt = formatOf(p)
      const data: Buffer = !keep && fmt ? await encodeImage(raw, { format: fmt, quality: 95, keepMeta: false }) : raw
      zip.file(`${String(i + 1).padStart(pad, '0')}${extname(p).toLowerCase()}`, data)
    }
    const data = await zip.generateAsync({ type: 'nodebuffer', compression: 'STORE' })
    const saved = await core.desktop.saveBytes(`BABUForge_${list.length}장.zip`, data, { name: 'ZIP', extensions: ['zip'] })
    return c.json({ saved, count: list.length })
  })

  app.post('/api/library/bulk', async (c) => {
    const b = (await c.req.json()) as { ids?: unknown; action?: unknown }
    if (b.action === 'trash') {
      const paths = ids(b.ids)
        .map((id) => core.images.get(id)?.path)
        .filter((p): p is string => !!p)
      const r = await core.undo.hold(paths)
      return c.json({ count: r.count, ...(r.batch ? { undo: r.batch } : {}) })
    }
    if (b.action !== 'favorite' && b.action !== 'unfavorite') return c.json({ error: 'bad action' }, 400)
    let n = 0
    for (const id of ids(b.ids)) {
      if (!core.images.get(id)) continue
      core.images.setFavorite(id, b.action === 'favorite')
      n++
    }
    core.events.emit({ type: 'imagesChanged' })
    return c.json({ count: n })
  })

  // ---------- editor ----------
  app.get('/api/editor', (c) => c.json(core.editor.status()))
  app.post('/api/editor/install', async (c) => {
    try {
      await core.editor.install()
      await core.editor.probeGpus()
      return c.json(core.editor.status())
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400)
    }
  })
  app.post('/api/editor/gpus', async (c) => c.json(await core.editor.probeGpus()))
  /** Downloads the background removal model (once). */
  app.post('/api/editor/rembg/install', async (c) => {
    try {
      await core.editor.rembg.install()
      return c.json(core.editor.status())
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400)
    }
  })

  /** Upscales a small square of one image with a model, to compare models before running. */
  app.post('/api/editor/preview', async (c) => {
    const b = (await c.req.json()) as { path?: unknown; model?: unknown; scale?: unknown; gpu?: unknown }
    if (typeof b.path !== 'string') return c.json({ error: '이미지를 고르세요' }, 400)
    try {
      return c.json(
        await core.editor.preview(b.path, {
          model: b.model as never,
          scale: typeof b.scale === 'number' ? b.scale : 4,
          gpu: typeof b.gpu === 'number' ? b.gpu : -1
        })
      )
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400)
    }
  })

  app.post('/api/editor/models/:id', async (c) => {
    try {
      await core.editor.installModel(c.req.param('id') as never)
      return c.json(core.editor.status())
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400)
    }
  })

  /** Turns image ids, scenes and folders into a list of image file paths. */
  app.post('/api/editor/expand', async (c) => {
    const b = (await c.req.json()) as { imageIds?: unknown; sceneIds?: unknown; folders?: unknown; paths?: unknown }
    const out: string[] = []
    for (const id of ids(b.imageIds)) {
      const p = core.images.get(id)?.path
      if (p && existsSync(p)) out.push(p)
    }
    for (const id of ids(b.sceneIds)) {
      if (core.scenes.scene(id)) out.push(...imagesInFolder(core.scenes.dirOf(id)))
    }
    const folders = Array.isArray(b.folders) ? (b.folders as { path?: unknown; recursive?: unknown }[]) : []
    for (const f of folders) if (typeof f.path === 'string' && existsSync(f.path)) out.push(...imagesInFolder(f.path, f.recursive === true))
    for (const p of strs(b.paths)) if (existsSync(p) && IMAGE_EXT.has(extname(p).toLowerCase())) out.push(p)
    const unique = [...new Set(out)]
    for (const p of unique) editorFiles.add(norm(p))
    return c.json(unique)
  })

  app.post('/api/editor/pick-folder', async (c) => {
    if (!core.desktop) return c.json({ error: '데스크톱 앱에서만 쓸 수 있습니다' }, 400)
    return c.json({ path: await core.desktop.pickFolder() })
  })

  /**
   * Saves a picture painted in the Editor. Body: PNG from the canvas. The source's generation
   * data is carried over (when kept) and the result never overwrites a file.
   */
  /**
   * Saves an edited copy of `source` (paint, director tools) with the Editor's output options,
   * keeping the source's metadata when asked, and adds it to the library next to its source.
   */
  const saveEdited = async (source: string, painted: Buffer, opts: EditorOptions, suffix: string): Promise<string> => {
    const meta = await readImageText(readFileSync(source))
    const format = opts.format === 'original' ? (formatOf(source) ?? 'png') : opts.format
    const transparentLossless = core.settings.get().webpTransparentLossless
    const data = await encodeImage(painted, { format, quality: opts.quality, keepMeta: opts.keepMeta, transparentLossless }, meta)
    const dir = opts.outputMode === 'folder' ? opts.outputDir : dirname(source)
    const stem = source.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, '') + suffix
    const path = writeUnique(dir, stem, EXT[format], data)
    const known = core.images.byPath(source)
    if (known || opts.outputMode === 'beside') {
      const size = await imageSize(data)
      const parsed = parseNaiMetadata(meta)
      const rec = core.images.insert({
        path,
        source: 'edited',
        createdAt: Date.now(),
        model: known?.model ?? parsed.model ?? null,
        seed: known?.seed ?? parsed.seed ?? null,
        width: size.width,
        height: size.height,
        params: known?.params ?? null,
        sceneId: opts.outputMode === 'beside' ? (known?.sceneId ?? null) : null
      })
      core.events.emit({ type: 'image', image: rec })
    }
    editorFiles.add(norm(path))
    return path
  }

  app.post('/api/editor/save-image', async (c) => {
    const source = c.req.query('source') ?? ''
    if (!allowed(source) || !existsSync(source)) return c.json({ error: '원본 파일을 찾을 수 없습니다' }, 400)
    let opts: EditorOptions
    let suffix = '_edit'
    try {
      const raw = JSON.parse(decodeURIComponent(c.req.header('x-options') ?? '%7B%7D')) as { suffix?: unknown }
      opts = sanitizeEditorOptions(raw)
      // A painted copy has no scale; it gets "_edit" unless the user set another ending.
      if (typeof raw.suffix === 'string') suffix = opts.suffix.replaceAll('{scale}', '')
    } catch {
      return c.json({ error: '저장 옵션이 잘못되었습니다' }, 400)
    }
    if (opts.outputMode === 'folder' && !opts.outputDir.trim()) return c.json({ error: '출력 폴더를 고르세요' }, 400)
    return c.json({ path: await saveEdited(source, Buffer.from(await c.req.arrayBuffer()), opts, suffix) })
  })

  /**
   * NovelAI director tools on an image file. The image is sent as a PNG without metadata. The
   * result is saved like an edit ("_bg", "_lineart", …) and added to the Editor's inputs.
   */
  app.post('/api/director/run', async (c) => {
    const b = (await c.req.json()) as { path?: unknown; tool?: unknown; prompt?: unknown; emotion?: unknown; defry?: unknown; options?: unknown }
    const source = typeof b.path === 'string' ? b.path : ''
    if (!allowed(source) || !existsSync(source)) return c.json({ error: '원본 파일을 찾을 수 없습니다' }, 400)
    const tool = DIRECTOR_TOOLS.find((t) => t.id === b.tool)
    if (!tool) return c.json({ error: '알 수 없는 디렉터 툴입니다' }, 400)
    const opts = sanitizeEditorOptions(b.options)
    if (opts.outputMode === 'folder' && !opts.outputDir.trim()) return c.json({ error: '출력 폴더를 고르세요' }, 400)
    try {
      const token = core.naiToken()
      const png = await sharp(readFileSync(source), { failOn: 'none' }).rotate().png().toBuffer()
      const size = await imageSize(png)
      const sub = await core.subscription()
      const cost = directorCost(tool.id, size.width, size.height, sub)
      if (cost > 0 && core.settings.get().freeOnly) {
        return c.json({ error: `${tool.label}에 ${cost} Anlas가 들어 보내지 않았습니다. 설정에서 "무료가 아니면 보내지 않기"를 끄면 실행됩니다.` }, 400)
      }
      const defry = Math.max(0, Math.min(5, Math.round(Number(b.defry) || 0)))
      const extra = typeof b.prompt === 'string' ? b.prompt.trim() : ''
      const emotion = typeof b.emotion === 'string' && (EMOTIONS as readonly string[]).includes(b.emotion) ? b.emotion : 'neutral'
      const result = await core.exclusive(() =>
        tool.id === 'upscale'
          ? upscaleImage(token, png)
          : augmentImage(token, {
              reqType: tool.id,
              imageBase64: png.toString('base64'),
              width: size.width,
              height: size.height,
              ...(tool.id === 'colorize' ? { prompt: extra, defry } : {}),
              ...(tool.id === 'emotion' ? { prompt: `${emotion};;${extra}`, defry } : {})
            })
      )
      const path = await saveEdited(source, Buffer.from(result), opts, tool.suffix)
      if (cost > 0) void core.refreshSubscription()
      return c.json({ path, cost })
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400)
    }
  })

  /** Paint work file (layers) through a save dialog. */
  app.post('/api/editor/save-work', async (c) => {
    if (!core.desktop) return c.json({ error: '이 환경에서는 저장 창을 열 수 없습니다' }, 400)
    const name = decodeURIComponent(c.req.header('x-file-name') ?? 'work.babupaint').replace(/[<>:"/\\|?*]/g, '_')
    const saved = await core.desktop.saveBytes(name, new Uint8Array(await c.req.arrayBuffer()), { name: 'BABUForge 그림 작업', extensions: ['babupaint'] })
    return c.json({ saved })
  })

  app.post('/api/editor/run', async (c) => {
    const b = (await c.req.json()) as { paths?: unknown; options?: unknown }
    try {
      return c.json(core.editor.enqueue(strs(b.paths), b.options))
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400)
    }
  })
  app.post('/api/editor/cancel', async (c) => {
    const b = (await c.req.json().catch(() => ({}))) as { jobId?: unknown }
    core.editor.cancel(Number.isInteger(b.jobId) ? (b.jobId as number) : undefined)
    return c.json(core.editor.status())
  })
  app.post('/api/editor/clear', (c) => {
    core.editor.clearFinished()
    return c.json(core.editor.status())
  })
  app.post('/api/editor/open-output', async (c) => {
    const b = (await c.req.json()) as { path?: unknown }
    if (typeof b.path === 'string' && existsSync(b.path) && core.desktop) core.desktop.reveal(b.path)
    return c.json({ ok: true })
  })

  return allowed
}
