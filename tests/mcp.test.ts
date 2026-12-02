import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '@core/core'
import { buildMcpApp, mcpKey } from '@core/mcp'
import type { Subscription } from '@shared/nai/cost'
import type { NaiPayload } from '@shared/nai/payload'

const OPUS: Subscription = { tier: 'opus', expired: false, anlas: 50, usage: { percent: 80, purchasedPercent: 0, isNegative: false, timeUntilNextPercent: 60 } }
const PORT = 4120
let core: Core
let dir: string
let sent: NaiPayload[]

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'babu-mcp-'))
  sent = []
  const out = await sharp({ create: { width: 832, height: 1216, channels: 3, background: '#59f' } }).png().toBuffer()
  core = createCore({
    version: '9.9.9',
    dataDir: dir,
    picturesDir: dir,
    cipher: { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() },
    queue: {
      subscription: async () => OPUS,
      sleep: async () => {},
      generate: async (_t, p) => {
        sent.push(p)
        return out
      }
    }
  })
  core.tokens.write('pst-x')
})
afterEach(() => {
  app = null
  core.close()
  rmSync(dir, { recursive: true, force: true })
})

// One app per test, as in the running server (it remembers which images each job made).
let app: ReturnType<typeof buildMcpApp> | null = null
const rpc = async (body: unknown, headers: Record<string, string> = {}): Promise<{ status: number; json: any }> => {
  const key = mcpKey(dir)
  app ??= buildMcpApp(core, () => key, () => PORT)
  const res = await app.request(`http://127.0.0.1:${PORT}/mcp`, {
    method: 'POST',
    headers: { host: `127.0.0.1:${PORT}`, authorization: `Bearer ${key}`, 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body)
  })
  const raw = res.status === 202 ? '' : await res.text()
  let json: any = null
  try {
    json = raw ? JSON.parse(raw) : null
  } catch {
    json = raw
  }
  return { status: res.status, json }
}
const tool = async (name: string, args: Record<string, unknown> = {}): Promise<any> => {
  const r = await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
  return r.json.result
}
const textOf = (result: any): any => JSON.parse(result.content.find((c: any) => c.type === 'text').text)

describe('MCP endpoint', () => {
  it('speaks the protocol and lists its tools', async () => {
    const init = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } })
    expect(init.json.result).toMatchObject({ protocolVersion: '2025-03-26', serverInfo: { name: 'babuforge', version: '9.9.9' }, capabilities: { tools: {} } })
    expect((await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202)
    const list = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    expect(list.json.result.tools.map((t: any) => t.name)).toEqual(['get_status', 'list_items', 'get_main_prompt', 'estimate', 'generate', 'job_status', 'get_image', 'cancel'])
    expect((await rpc({ jsonrpc: '2.0', id: 3, method: 'nope' })).json.error.code).toBe(-32601)
  })

  it('refuses wrong keys, other hosts and browser pages', async () => {
    expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, { authorization: 'Bearer wrong' })).status).toBe(401)
    expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, { host: 'evil.example' })).status).toBe(403)
    expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, { origin: 'https://evil.example' })).status).toBe(403)
  })

  it('generates, reports the job and returns the image', async () => {
    core.characters.create({ folderId: null, name: '하루', prompt: 'girl, red hair', negativePrompt: '' })
    expect(textOf(await tool('list_items', { kind: 'characters' }))).toMatchObject([{ name: '하루', prompt: 'girl, red hair' }])
    const est = textOf(await tool('estimate', { prompt: '1girl', width: 832, height: 1216 }))
    expect(est).toMatchObject({ free: true, total: 0 })
    const started = textOf(await tool('generate', { prompt: '1girl, smile', model: 'v4.5-full', characters: [{ prompt: 'girl', x: 0.2, y: 0.8 }], count: 2 }))
    for (let i = 0; i < 200 && core.queue.list().some((j) => j.status === 'running' || j.status === 'pending'); i++) await new Promise((r) => setTimeout(r, 10))
    const status = textOf(await tool('job_status', { job_id: started.job_id }))
    expect(status).toMatchObject({ status: 'done', done: 2, total: 2 })
    expect(status.images).toHaveLength(2)
    expect(sent[0]!.input).toContain('1girl, smile')
    expect(sent[0]!.parameters.use_coords).toBe(true)
    const img = await tool('get_image', { image_id: status.images[0].image_id, size: 256 })
    expect(img.content[0]).toMatchObject({ type: 'image', mimeType: 'image/webp' })
  })

  it('does not spend Anlas unless the user allowed it', async () => {
    const r = await tool('generate', { prompt: 'x', width: 1600, height: 1600 })
    expect(r.isError).toBe(true)
    expect(r.content[0].text).toContain('Anlas')
    expect(sent).toHaveLength(0)
  })
})
