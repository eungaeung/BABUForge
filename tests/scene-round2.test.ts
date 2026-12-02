import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '@core/core'
import { buildApp, KEY_HEADER } from '@core/server'
import { exportPreset, importPreset } from '@core/scene-tools'
import { presetKey } from '@core/scenes'
import type { NaiPayload } from '@shared/nai/payload'
import { DEFAULT_WORKSPACE, newBlock } from '@shared/workspace'

let core: Core
let dir: string
let root: string
let sent: NaiPayload[]

const png = (w: number, h: number, color: string): Promise<Buffer> => sharp({ create: { width: w, height: h, channels: 3, background: color } }).png().toBuffer()

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'babu-scene2-'))
  root = join(dir, 'scenes')
  sent = []
  core = createCore({
    version: 't',
    dataDir: dir,
    picturesDir: dir,
    cipher: { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() },
    queue: {
      subscription: async () => ({ tier: 'opus', expired: false, anlas: 999, usage: { percent: 50, purchasedPercent: 0, isNegative: false, timeUntilNextPercent: 60 } }),
      sleep: async () => {},
      generate: async (_t, p) => {
        sent.push(p)
        return png(p.parameters.width as number, p.parameters.height as number, '#888')
      }
    }
  })
  core.settings.update({ sceneSaveDir: root, delayMinMs: 0, delayMaxMs: 0 })
  core.tokens.write('pst-x')
})
afterEach(() => {
  core.close()
  rmSync(dir, { recursive: true, force: true })
})

const preset = (name: string) => core.changeTree('scene_preset', () => core.scenes.createPreset(null, name, { ...DEFAULT_WORKSPACE, blocks: [newBlock('b', '1girl')] }))
const scene = (presetId: number, name: string, prompt = '') =>
  core.changeTree('scene_preset', () => {
    const s = core.scenes.createScene(presetId, name)
    return prompt ? core.scenes.updateScene(s.id, { prompt }) : s
  })
const call = async (method: string, path: string, body?: unknown): Promise<any> => {
  const res = await buildApp(core, 'k', () => 4101).request(`http://127.0.0.1:4101${path}`, {
    method,
    headers: { host: '127.0.0.1:4101', [KEY_HEADER]: 'k', 'content-type': 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  })
  return res.json()
}
const settle = async (): Promise<void> => {
  for (let i = 0; i < 500 && core.queue.list().some((j) => ['pending', 'running'].includes(j.status)); i++) await new Promise((r) => setTimeout(r, 10))
}

describe('scene reservations', () => {
  it('sets the chosen scenes to one number', async () => {
    const p = preset('P')
    const a = scene(p.id, 'A')
    const b = scene(p.id, 'B')
    const c = scene(p.id, 'C')
    core.scenes.reserve(c.id, 7)
    await call('POST', `/api/scene-presets/${p.id}/set-reservations`, { count: 3, sceneIds: [a.id, b.id] })
    expect([a, b, c].map((s) => core.scenes.scene(s.id)!.reserved)).toEqual([3, 3, 7])
  })

  it('takes turns between scenes when "한 장씩 돌아가며" is on', async () => {
    const p = preset('P')
    const ids = ['A', 'B', 'C'].map((n) => scene(p.id, n, n.toLowerCase()).id)
    for (const id of ids) core.scenes.reserve(id, 2)
    core.settings.update({ sceneTurns: true })
    await call('POST', `/api/scene-presets/${p.id}/generate`)
    await settle()
    // The scene prompt goes after the base prompt; read which scene each request was for.
    const order = sent.map((s) => s.input.match(/\b([abc])\b/)?.[1])
    expect(order).toEqual(['a', 'b', 'c', 'a', 'b', 'c'])
    expect(ids.map((id) => core.scenes.scene(id)!.reserved)).toEqual([0, 0, 0])
  })

  it('makes each scene in one go by default', async () => {
    const p = preset('P')
    const ids = ['A', 'B'].map((n) => scene(p.id, n, n.toLowerCase()).id)
    for (const id of ids) core.scenes.reserve(id, 2)
    await call('POST', `/api/scene-presets/${p.id}/generate`)
    await settle()
    expect(sent.map((s) => s.input.match(/\b([ab])\b/)?.[1])).toEqual(['a', 'a', 'b', 'b'])
  })
})

describe('scene copy and move', () => {
  it('copies settings only, or moves the scene with its folder and images', async () => {
    const p = preset('From')
    const q = preset('To')
    const s = scene(p.id, 'Room', 'classroom')
    const img = join(core.scenes.dirOf(s.id), 'x.png')
    writeFileSync(img, await png(8, 8, '#000'))
    const rec = core.images.insert({ path: img, source: 'scene', createdAt: 1, model: null, seed: null, width: 8, height: 8, params: null, sceneId: s.id })

    const copy = await call('POST', `/api/scenes/${s.id}/transfer`, { presetId: q.id, move: false })
    expect(core.scenes.scene(copy.id)).toMatchObject({ presetId: q.id, name: 'Room', prompt: 'classroom' })
    expect(core.images.forScene(copy.id, false)).toHaveLength(0)

    // The target already has "Room", so the moved one becomes "Room 2".
    const moved = await call('POST', `/api/scenes/${s.id}/transfer`, { presetId: q.id, move: true })
    expect(moved).toMatchObject({ id: s.id, presetId: q.id, name: 'Room 2' })
    expect(core.scenes.scenes(p.id)).toHaveLength(0)
    const newPath = join(root, 'To', 'Room 2', 'x.png')
    expect(existsSync(newPath)).toBe(true)
    expect(core.images.get(rec.id)!.path).toBe(newPath)
  })
})

describe('preset import modes', () => {
  it('appends scenes, or replaces the preset keeping same-name scenes and their images', () => {
    const src = preset('Src')
    scene(src.id, 'One', 'one new')
    scene(src.id, 'Two', 'two')
    core.workspaces.put(presetKey(src.id), { ...core.workspaces.get(presetKey(src.id)), blocks: [newBlock('b', 'from file')] })
    const file = exportPreset(core, src.id)

    const dst = preset('Dst')
    const one = scene(dst.id, 'One', 'one old')
    const old = scene(dst.id, 'Old')
    core.scenes.reserve(one.id, 4)

    core.changeTree('scene_preset', () => importPreset(core, file, { mode: 'append', presetId: dst.id }))
    expect(core.scenes.scenes(dst.id).map((s) => s.name)).toEqual(['One', 'Old', 'One 2', 'Two'])

    const other = preset('Other')
    const keep = scene(other.id, 'One', 'one old')
    scene(other.id, 'Gone')
    core.scenes.reserve(keep.id, 2)
    core.changeTree('scene_preset', () => importPreset(core, file, { mode: 'replace', presetId: other.id }))
    const after = core.scenes.scenes(other.id)
    expect(after.map((s) => s.name)).toEqual(['One', 'Two'])
    expect(after[0]).toMatchObject({ id: keep.id, prompt: 'one new', reserved: 2 })
    expect(core.workspaces.get(presetKey(other.id)).blocks[0]!.text).toBe('from file')
    expect(old.id).toBeGreaterThan(0)
  })
})

describe('scene inpainting', () => {
  it("uses the preset's source and mask with each scene's prompt, at the picture's size", async () => {
    const p = preset('P')
    const one = scene(p.id, 'One', 'smile')
    const two = core.changeTree('scene_preset', () => {
      const s = core.scenes.createScene(p.id, 'Two')
      return core.scenes.updateScene(s.id, { prompt: 'crying', width: 1216, height: 832 })
    })
    const path = join(dir, 'base.png')
    writeFileSync(path, await png(830, 1210, '#00f'))
    const maskPath = join(dir, 'mask.png')
    writeFileSync(maskPath, await png(830, 1210, '#fff'))
    const key = presetKey(p.id)
    core.workspaces.put(key, { ...core.workspaces.get(key), source: { path, strength: 0.8, noise: 0, maskPath } })

    await call('POST', `/api/scenes/${one.id}/generate-one`)
    await call('POST', `/api/scenes/${two.id}/generate-one`)
    await settle()
    expect(sent.map((r) => r.action)).toEqual(['infill', 'infill'])
    expect(sent[0]!.input).toContain('smile')
    expect(sent[1]!.input).toContain('crying')
    // The scene's own 1216×832 would stretch the picture.
    expect(sent.map((r) => [r.parameters.width, r.parameters.height])).toEqual([
      [832, 1216],
      [832, 1216]
    ])
    expect(core.images.forScene(one.id, false)).toHaveLength(1)
    expect(core.images.forScene(two.id, false)).toHaveLength(1)

    // Without the source the scene's size counts again.
    core.workspaces.put(key, { ...core.workspaces.get(key), source: undefined })
    await call('POST', `/api/scenes/${two.id}/generate-one`)
    await settle()
    expect(sent[2]!.action).toBe('generate')
    expect([sent[2]!.parameters.width, sent[2]!.parameters.height]).toEqual([1216, 832])
  })
})
