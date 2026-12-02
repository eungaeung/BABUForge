import { randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { Hono } from 'hono'
import { serve, type ServerType } from '@hono/node-server'
import type { Core } from './core'
import { snapshotWorkspace } from './workspace'
import { makeThumbnail } from './image-io'
import { estimateCost, FREE_MISS_TEXT } from '@shared/nai/cost'
import { MODEL, isV5 } from '@shared/nai/models'
import { DEFAULT_WORKSPACE, joinBlocks, newBlock, type Workspace } from '@shared/workspace'
import { sanitizeCenter, type CharacterPrompt } from '@shared/nai/params'
import { fitResolution } from '@shared/nai/resolution'
import type { McpState } from '@shared/api'

/**
 * MCP server (Model Context Protocol, Streamable HTTP with JSON answers) so AI tools such as
 * Claude can drive BABUForge: read the library, estimate, generate, follow jobs and look at
 * results. It listens on 127.0.0.1 only, on a port of its own, and every request needs the
 * MCP key as a Bearer token. Anlas are only spent when the user allowed it in Settings, and the
 * app's "free only" guard still applies.
 */

const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']

interface Tool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }

const MODELS: Record<string, string> = {
  'v5-curated': MODEL.v5Curated,
  'v5-full': MODEL.v5Full,
  'v4.5-full': MODEL.v45Full,
  'v4.5-curated': MODEL.v45Curated
}

const GENERATE_SCHEMA = {
  type: 'object',
  properties: {
    prompt: { type: 'string', description: 'Base prompt (Danbooru tags, comma separated). Fragments like <name> are filled in.' },
    negative_prompt: { type: 'string', description: 'Negative prompt. Default: the Main negative.' },
    characters: {
      type: 'array',
      description: 'Character prompts. Default: none. x/y (0-1) place the character when given.',
      items: {
        type: 'object',
        properties: { prompt: { type: 'string' }, negative_prompt: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' } },
        required: ['prompt']
      }
    },
    model: { type: 'string', enum: Object.keys(MODELS), description: 'Default: the Main model.' },
    width: { type: 'integer', description: 'Default: the Main width. Rounded to a multiple of 64.' },
    height: { type: 'integer' },
    steps: { type: 'integer', minimum: 1, maximum: 50 },
    seed: { type: 'integer', description: 'Fixed seed; omit for random.' },
    count: { type: 'integer', minimum: 1, maximum: 20, description: 'Images to make (default 1).' },
    base: { type: 'string', enum: ['main', 'none'], description: 'Start from the Main panel settings (default) or from defaults.' }
  },
  required: ['prompt']
}

const TOOLS: Tool[] = [
  { name: 'get_status', description: 'Account (tier, Anlas, V5 gauge), whether paid generation is allowed, and the generation queue.', inputSchema: { type: 'object', properties: {} } },
  {
    name: 'list_items',
    description: 'Lists library items: characters and fragments (with their prompt text), references, vibes, scene presets.',
    inputSchema: {
      type: 'object',
      properties: { kind: { type: 'string', enum: ['characters', 'fragments', 'references', 'vibes', 'scene_presets'] } },
      required: ['kind']
    }
  },
  { name: 'get_main_prompt', description: 'The Main panel: prompt, negative, parameters and the characters that are on.', inputSchema: { type: 'object', properties: {} } },
  { name: 'estimate', description: 'Anlas cost of a generate request without sending it.', inputSchema: GENERATE_SCHEMA },
  {
    name: 'generate',
    description:
      'Queues images. Refused when it would cost Anlas and the user has not allowed paid MCP generation. Returns a job id; poll job_status, then get_image.',
    inputSchema: GENERATE_SCHEMA
  },
  {
    name: 'job_status',
    description: 'Status of a generate job and the images it produced so far.',
    inputSchema: { type: 'object', properties: { job_id: { type: 'integer' } }, required: ['job_id'] }
  },
  {
    name: 'get_image',
    description: 'Returns a generated image (resized) so you can look at it, with its seed and prompt.',
    inputSchema: { type: 'object', properties: { image_id: { type: 'integer' }, size: { type: 'integer', description: 'Longest side in pixels (default 768, max 1536).' } }, required: ['image_id'] }
  },
  {
    name: 'cancel',
    description: 'Cancels one job, or every job when job_id is omitted.',
    inputSchema: { type: 'object', properties: { job_id: { type: 'integer' } } }
  }
]

class ToolError extends Error {}

/** The MCP endpoint and its tools. */
export function buildMcpApp(core: Core, getKey: () => string, getPort: () => number): Hono {
  const app = new Hono()
  /** Image ids per job started through MCP. */
  const jobImages = new Map<number, number[]>()

  app.use('*', async (c, next) => {
    const host = c.req.header('host')
    if (host !== `127.0.0.1:${getPort()}` && host !== `localhost:${getPort()}`) return c.text('bad host', 403)
    // Browsers send Origin; MCP clients do not. Pages must not reach this endpoint.
    const origin = c.req.header('origin')
    if (origin && origin !== 'null') return c.text('origin not allowed', 403)
    const auth = c.req.header('authorization') ?? ''
    const given = Buffer.from(auth.replace(/^Bearer\s+/i, ''))
    const key = Buffer.from(getKey())
    if (given.length !== key.length || !timingSafeEqual(given, key)) return c.json({ error: 'unauthorized' }, 401)
    await next()
  })

  const text = (value: unknown): Content[] => [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }]

  /** Builds the job for a generate / estimate call. */
  const plan = (a: Record<string, unknown>): { ws: Workspace; characters: CharacterPrompt[]; count: number } => {
    if (typeof a.prompt !== 'string' || !a.prompt.trim()) throw new ToolError('prompt is required')
    const base: Workspace = a.base === 'none' ? structuredClone(DEFAULT_WORKSPACE) : core.workspaces.get('main')
    const params = { ...base.params }
    if (typeof a.model === 'string') {
      if (!MODELS[a.model]) throw new ToolError(`unknown model: ${a.model}`)
      params.model = MODELS[a.model]!
    }
    const size = fitResolution(Number(a.width) || params.width, Number(a.height) || params.height)
    params.width = size.width
    params.height = size.height
    if (Number.isInteger(a.steps)) params.steps = Math.max(1, Math.min(50, a.steps as number))
    params.seed = Number.isInteger(a.seed) ? (a.seed as number) : null
    const chars: CharacterPrompt[] = Array.isArray(a.characters)
      ? (a.characters as Record<string, unknown>[]).slice(0, isV5(params.model) ? 32 : 6).map((c) => {
          const center = typeof c.x === 'number' && typeof c.y === 'number' ? sanitizeCenter({ x: c.x, y: c.y }, !isV5(params.model)) : undefined
          return {
            prompt: typeof c.prompt === 'string' ? c.prompt : '',
            negativePrompt: typeof c.negative_prompt === 'string' ? c.negative_prompt : '',
            enabled: true,
            ...(center ? { center } : {})
          }
        })
      : []
    params.useCoords = chars.some((c) => c.center)
    const ws: Workspace = {
      ...base,
      blocks: [newBlock('MCP', a.prompt)],
      negativePrompt: typeof a.negative_prompt === 'string' ? a.negative_prompt : base.negativePrompt,
      characterIds: [],
      referenceIds: [],
      vibeIds: [],
      params
    }
    delete ws.source
    const count = Math.max(1, Math.min(20, Number.isInteger(a.count) ? (a.count as number) : 1))
    return { ws, characters: chars, count }
  }

  const estimateFor = async (a: Record<string, unknown>): Promise<{ total: number; free: boolean; reasons: string[] }> => {
    const { ws, count } = plan(a)
    const sub = await core.subscription()
    const est = estimateCost({ model: ws.params.model, width: ws.params.width, height: ws.params.height, steps: ws.params.steps, count }, sub)
    return { total: est.total, free: est.free, reasons: est.misses.map((m) => FREE_MISS_TEXT[m]) }
  }

  const call = async (name: string, a: Record<string, unknown>): Promise<Content[]> => {
    switch (name) {
      case 'get_status': {
        const acc = core.account()
        const s = core.settings.get()
        return text({
          account: acc.accounts?.find((x) => x.active)?.label ?? null,
          token: acc.tokenStatus,
          subscription: acc.subscription ?? null,
          free_only: s.freeOnly,
          mcp_paid_allowed: s.mcpAllowPaid,
          queue: core.queue.list().map((j) => ({ id: j.id, label: j.label, status: j.status, done: j.done, total: j.total, note: j.note }))
        })
      }
      case 'list_items': {
        switch (a.kind) {
          case 'characters': {
            const items = core.trees.character.data().items
            return text(core.characters.getMany(items.map((i) => i.id)).map((c) => ({ id: c.id, name: c.name, prompt: c.prompt, negative_prompt: c.negativePrompt })))
          }
          case 'fragments':
            return text(core.fragments.all().map((f) => ({ name: f.name, usage: `<${f.name}>`, lines: f.content.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#')).slice(0, 20) })))
          case 'references':
            return text(core.trees.reference.data().items.map((i) => ({ id: i.id, name: i.name })))
          case 'vibes':
            return text(core.trees.vibe.data().items.map((i) => ({ id: i.id, name: i.name })))
          case 'scene_presets':
            return text(core.trees.scene_preset.data().items.map((i) => ({ id: i.id, name: i.name })))
          default:
            throw new ToolError('kind must be one of characters, fragments, references, vibes, scene_presets')
        }
      }
      case 'get_main_prompt': {
        const ws = core.workspaces.get('main')
        const chars = core.characters.getMany(ws.characterIds)
        return text({
          prompt: joinBlocks(ws.blocks),
          negative_prompt: ws.negativePrompt,
          params: ws.params,
          characters_on: chars.map((c) => ({ id: c.id, name: c.name, prompt: c.prompt }))
        })
      }
      case 'estimate':
        return text(await estimateFor(a))
      case 'generate': {
        const est = await estimateFor(a)
        if (!est.free && !core.settings.get().mcpAllowPaid) {
          throw new ToolError(
            `This would cost about ${est.total} Anlas (${est.reasons.join('; ')}). The user has not allowed paid generation through MCP (Settings › AI 도구 연결). Change size/steps to stay free, or ask the user.`
          )
        }
        const { ws, characters, count } = plan(a)
        const job = snapshotWorkspace(ws, core.characters, core.fragments, { characters }, core.refs, core.vibes)
        const images: number[] = []
        const q = await core.queue.enqueue(job.base, count, { source: 'basic', label: 'MCP', make: job.make, onImage: (rec) => images.push(rec.id) })
        jobImages.set(q.id, images)
        return text({ job_id: q.id, count, estimated_anlas: est.total })
      }
      case 'job_status': {
        const id = Number(a.job_id)
        const j = core.queue.list().find((x) => x.id === id)
        if (!j) throw new ToolError(`no job ${id}`)
        const ids = jobImages.get(id) ?? []
        return text({
          status: j.status,
          done: j.done,
          total: j.total,
          ...(j.error ? { error: j.error } : {}),
          ...(j.note ? { note: j.note } : {}),
          images: ids.map((i) => core.images.get(i)).filter(Boolean).map((r) => ({ image_id: r!.id, seed: r!.seed, width: r!.width, height: r!.height, path: r!.path }))
        })
      }
      case 'get_image': {
        const rec = core.images.get(Number(a.image_id))
        if (!rec || !existsSync(rec.path)) throw new ToolError('image not found')
        const size = Math.max(128, Math.min(1536, Number(a.size) || 768))
        const thumb = await makeThumbnail(rec.path, rec.width >= rec.height ? size : Math.round((size * rec.width) / rec.height))
        if (!thumb) throw new ToolError('image could not be read')
        return [
          { type: 'image', data: thumb.toString('base64'), mimeType: 'image/webp' },
          ...text({ image_id: rec.id, seed: rec.seed, model: rec.model, prompt: rec.params?.prompt ?? null, path: rec.path })
        ]
      }
      case 'cancel':
        core.queue.cancel(Number.isInteger(a.job_id) ? (a.job_id as number) : undefined)
        return text({ ok: true })
      default:
        throw new ToolError(`unknown tool: ${name}`)
    }
  }

  type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> }

  const handle = async (m: Rpc): Promise<Record<string, unknown> | null> => {
    const isRequest = m.id !== undefined && m.id !== null
    const reply = (result: unknown): Record<string, unknown> => ({ jsonrpc: '2.0', id: m.id, result })
    const error = (code: number, message: string): Record<string, unknown> => ({ jsonrpc: '2.0', id: m.id ?? null, error: { code, message } })
    if (!isRequest) return null
    switch (m.method) {
      case 'initialize': {
        const asked = typeof m.params?.protocolVersion === 'string' ? m.params.protocolVersion : PROTOCOLS[0]!
        return reply({
          protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'babuforge', version: core.version },
          instructions:
            'BABUForge makes NovelAI images on the user\'s PC. Use estimate before generate; generation that costs Anlas is refused unless the user allowed it. After generate, poll job_status until done, then get_image to look at results.'
        })
      }
      case 'ping':
        return reply({})
      case 'tools/list':
        return reply({ tools: TOOLS })
      case 'tools/call': {
        const name = typeof m.params?.name === 'string' ? m.params.name : ''
        const args = (m.params?.arguments && typeof m.params.arguments === 'object' ? m.params.arguments : {}) as Record<string, unknown>
        try {
          return reply({ content: await call(name, args) })
        } catch (err) {
          // Tool failures go back to the model as a result it can read, not as a protocol error.
          return reply({ content: text((err as Error).message), isError: true })
        }
      }
      default:
        return error(-32601, `method not found: ${m.method}`)
    }
  }

  app.post('/mcp', async (c) => {
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }, 400)
    }
    const batch = Array.isArray(body)
    const out = (await Promise.all((batch ? (body as Rpc[]) : [body as Rpc]).map(handle))).filter((x): x is Record<string, unknown> => x !== null)
    if (!out.length) return c.body(null, 202)
    return c.json(batch ? out : out[0])
  })
  // No server-initiated stream: GET is not offered, as the transport allows.
  app.get('/mcp', (c) => c.text('method not allowed', 405))
  app.delete('/mcp', (c) => c.body(null, 204))
  return app
}

/** The MCP key, kept in a file of its own (not in the database, so not in backups). */
export function mcpKey(dataDir: string, regenerate = false): string {
  const file = join(dataDir, 'mcp-key.txt')
  if (!regenerate && existsSync(file)) {
    const k = readFileSync(file, 'utf8').trim()
    if (k.length >= 32) return k
  }
  const k = randomBytes(24).toString('base64url')
  writeFileSync(file, k)
  return k
}

/** Starts, stops or moves the MCP listener to match the settings. */
export class McpServer {
  private server: ServerType | null = null
  private port = 0
  private error: string | undefined
  private key: string

  constructor(private readonly core: Core) {
    this.key = mcpKey(core.dataDir)
    core.events.subscribe((e) => {
      if (e.type === 'settings') void this.sync()
    })
  }

  state(): McpState {
    const s = this.core.settings.get()
    return {
      on: s.mcpOn,
      running: this.server !== null,
      port: s.mcpPort,
      url: `http://127.0.0.1:${s.mcpPort}/mcp`,
      key: this.key,
      ...(this.error ? { error: this.error } : {})
    }
  }

  regenerateKey(): McpState {
    this.key = mcpKey(this.core.dataDir, true)
    return this.state()
  }

  async sync(): Promise<void> {
    const s = this.core.settings.get()
    const want = s.mcpOn ? s.mcpPort : 0
    if (this.server && this.port === want) return
    await this.close()
    if (!want) return
    const app = buildMcpApp(this.core, () => this.key, () => this.port)
    await new Promise<void>((resolve) => {
      const srv = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: want }, (info) => {
        this.port = (info as AddressInfo).port
        this.server = srv
        this.error = undefined
        resolve()
      })
      srv.on('error', (err: Error) => {
        this.error = `포트 ${want}을(를) 열지 못했습니다: ${err.message}`
        this.server = null
        resolve()
      })
    })
    this.core.events.emit({ type: 'mcp', state: this.state() })
  }

  close(): Promise<void> {
    const srv = this.server
    this.server = null
    this.port = 0
    return srv ? new Promise((done) => srv.close(() => done())) : Promise.resolve()
  }
}
