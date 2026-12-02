import type { Hono } from 'hono'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { imageSize } from './image-io'
import { fitResolution } from '@shared/nai/resolution'
import type { Core } from './core'
import { TreeError } from './tree-repo'
import { presetKey } from './scenes'
import { snapshotWorkspace } from './workspace'
import { PresetWatcher, syncPreset, type SyncResult } from './scene-sync'
import { effectiveSceneRoot, moveScenesToRoot, previewSceneRoot } from './scene-root'
import { bulkImages, exportPreset, importPreset, zipSceneImages, type BulkAction, type ImportMode } from './scene-tools'

const syncMessage = (r: SyncResult): string =>
  r.added || r.removed || r.moved ? `동기화: 추가 ${r.added} · 제거 ${r.removed} · 이동 ${r.moved}` : '동기화: 바뀐 파일 없음'
import { sceneNegative, scenePrompt, type PresetView, type Scene, type SceneCard } from '@shared/scenes'
import { defaultCenter, type CharacterPrompt } from '@shared/nai/params'

/** Scene presets, scenes, reservations and scene generation. */
export function sceneRoutes(app: Hono, core: Core): void {
  const { scenes } = core
  const changed = (presetId?: number): void => core.events.emit({ type: 'scenes', ...(presetId ? { presetId } : {}) })
  const watcher = new PresetWatcher(core, (presetId, r) => {
    core.events.emit({ type: 'notice', level: 'info', message: syncMessage(r) })
    changed(presetId)
  })

  const ids = (v: unknown): number[] | undefined => (Array.isArray(v) ? v.filter((x): x is number => Number.isInteger(x)) : undefined)
  const presetScenes = (presetId: number, wanted?: number[]): number[] => {
    const all = scenes.scenes(presetId).map((s) => s.id)
    return wanted ? all.filter((id) => wanted.includes(id)) : all
  }

  app.post('/api/scene-presets/watch', async (c) => {
    const b = (await c.req.json().catch(() => ({}))) as { presetId?: unknown }
    watcher.watch(Number.isInteger(b.presetId) ? (b.presetId as number) : null)
    return c.json({ ok: true })
  })

  /** "프리셋 동기화": reflects files added, removed or moved by hand in the preset's folders. */
  app.post('/api/scene-presets/:id/sync', async (c) => {
    const id = Number(c.req.param('id'))
    if (!scenes.preset(id)) return c.json({ error: '프리셋을 찾을 수 없습니다' }, 404)
    const r = await syncPreset(core, id)
    changed(id)
    return c.json({ ...r, message: syncMessage(r) })
  })

  /** "모든 프리셋 동기화": the same, for every preset. */
  app.post('/api/scene-presets/sync-all', async (c) => {
    const total: SyncResult = { added: 0, removed: 0, moved: 0 }
    const presets = core.trees.scene_preset.data().items
    for (const p of presets) {
      const r = await syncPreset(core, p.id)
      total.added += r.added
      total.removed += r.removed
      total.moved += r.moved
      changed(p.id)
    }
    return c.json({ ...total, message: `프리셋 ${presets.length}개 ${syncMessage(total)}` })
  })

  // ---------- scene save folder ----------

  const rootFrom = (v: unknown): { setting: string; root: string } | string => {
    const setting = typeof v === 'string' ? v.trim() : ''
    if (setting && !isAbsolute(setting)) return '전체 경로를 입력하세요 (예: D:\그림\씬)'
    return { setting, root: effectiveSceneRoot(setting, core.defaultSceneRoot()) }
  }

  /** What changing the scene save folder to `path` would do (counts for the dialog). */
  app.post('/api/scene-root/preview', async (c) => {
    const b = (await c.req.json().catch(() => ({}))) as { path?: unknown }
    const r = rootFrom(b.path)
    if (typeof r === 'string') return c.json({ error: r }, 400)
    return c.json(previewSceneRoot(core.db, scenes, r.root))
  })

  /**
   * Changes the scene save folder. With `move`, existing scenes follow: their folders move (or merge
   * into folders already there) and every preset is synced so images already in the new folders
   * join their scenes. Without it, only scenes made from now on use the new folder.
   */
  app.post('/api/scene-root/apply', async (c) => {
    const b = (await c.req.json().catch(() => ({}))) as { path?: unknown; move?: unknown }
    const r = rootFrom(b.path)
    if (typeof r === 'string') return c.json({ error: r }, 400)
    const move = b.move === true
    if (move && core.queue.list().some((j) => j.sceneId !== undefined && (j.status === 'pending' || j.status === 'running'))) {
      return c.json({ error: '씬 생성이 대기 중이거나 진행 중입니다. 끝나거나 취소한 뒤에 옮기세요.' }, 409)
    }
    const oldRoot = core.sceneRoot()
    const settings = core.settings.update({ sceneSaveDir: r.setting })
    core.events.emit({ type: 'settings', settings })
    if (!move) return c.json({ message: '이제부터 만드는 씬은 새 폴더에 저장됩니다. 기존 씬은 지금 폴더에 그대로 저장됩니다.' })

    const moved = moveScenesToRoot(core.db, scenes, r.root, oldRoot)
    scenes.ensureDirs()
    const total: SyncResult = { added: 0, removed: 0, moved: 0 }
    for (const p of core.trees.scene_preset.data().items) {
      const s = await syncPreset(core, p.id)
      total.added += s.added
      total.removed += s.removed
      total.moved += s.moved
    }
    changed()
    const count = moved.moved + moved.merged
    const parts = [
      count
        ? `씬 ${count}개를 새 폴더로 옮겼습니다 (이미지 ${moved.files}장${moved.merged ? ` · 이미 있던 폴더와 합친 씬 ${moved.merged}개` : ''})`
        : '씬 저장 폴더를 바꿨습니다'
    ]
    if (total.added) parts.push(`새 폴더에 있던 이미지 ${total.added}장을 씬에 넣었습니다`)
    if (moved.failed.length) parts.push(`옮기지 못한 씬 ${moved.failed.length}개는 원래 폴더에 남았습니다: ${moved.failed.slice(0, 3).join(' / ')}${moved.failed.length > 3 ? ' …' : ''}`)
    return c.json({ message: parts.join('. ') + '.', failed: moved.failed.length })
  })

  app.post('/api/scene-presets/:id/export', async (c) => {
    const id = Number(c.req.param('id'))
    try {
      const data = exportPreset(core, id)
      if (!core.desktop) return c.json(data)
      const saved = await core.desktop.saveBytes(`${data.name}.babupreset.json`, Buffer.from(JSON.stringify(data, null, 2)), {
        name: 'BABUForge 프리셋',
        extensions: ['json']
      })
      return c.json({ saved })
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400)
    }
  })

  app.post('/api/scene-presets/import', async (c) => {
    const b = (await c.req.json()) as { data?: unknown; folderId?: unknown; mode?: unknown; presetId?: unknown }
    const into: ImportMode =
      (b.mode === 'replace' || b.mode === 'append') && Number.isInteger(b.presetId)
        ? { mode: b.mode, presetId: b.presetId as number }
        : { mode: 'new', folderId: Number.isInteger(b.folderId) ? (b.folderId as number) : null }
    try {
      const id = core.changeTree('scene_preset', () => importPreset(core, b.data, into))
      changed(id)
      if (into.mode === 'replace') core.events.emit({ type: 'workspace', key: presetKey(id) })
      return c.json({ presetId: id })
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400)
    }
  })

  /** Favorites (or the newest image) of every / the selected scenes, as one zip. */
  app.post('/api/scene-presets/:id/zip', async (c) => {
    const id = Number(c.req.param('id'))
    const b = (await c.req.json().catch(() => ({}))) as { sceneIds?: unknown }
    const preset = scenes.preset(id)
    if (!preset) return c.json({ error: '프리셋을 찾을 수 없습니다' }, 404)
    if (!core.desktop) return c.json({ error: '데스크톱 앱에서만 쓸 수 있습니다' }, 400)
    try {
      const { data, count } = await zipSceneImages(core, presetScenes(id, ids(b.sceneIds)))
      const saved = await core.desktop.saveBytes(`${preset.name}.zip`, data, { name: 'ZIP', extensions: ['zip'] })
      return c.json({ saved, count })
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400)
    }
  })

  app.post('/api/scene-presets/:id/bulk', async (c) => {
    const id = Number(c.req.param('id'))
    const b = (await c.req.json()) as { action?: unknown; sceneIds?: unknown }
    const action = b.action as BulkAction
    if (!['clear-favorites', 'delete-unfavorited', 'delete-all'].includes(action)) return c.json({ error: 'bad action' }, 400)
    const r = await bulkImages(core, presetScenes(id, ids(b.sceneIds)), action)
    changed(id)
    core.events.emit({ type: 'imagesChanged' })
    return c.json(r)
  })

  const fail = (err: unknown): { error: string } | null => (err instanceof TreeError || err instanceof Error ? { error: err.message } : null)

  const view = (presetId: number): PresetView | null => {
    const preset = scenes.preset(presetId)
    if (!preset) return null
    const list = scenes.scenes(presetId)
    const stats = core.images.sceneStats(list.map((s) => s.id))
    const cards: SceneCard[] = list.map((s) => ({
      ...s,
      imageCount: stats.get(s.id)?.count ?? 0,
      coverImageId: stats.get(s.id)?.cover ?? null,
      busy: core.queue.sceneBusy(s.id)
    }))
    return { preset, scenes: cards }
  }

  /**
   * Queues `count` images of one scene, built from its preset's workspace (its I2I / inpainting
   * source included). Jobs with the same `turns` key take turns.
   */
  const enqueueScene = async (
    scene: Scene,
    count: number,
    fromReservation: boolean,
    extra: { turns?: string } = {}
  ): Promise<void> => {
    const preset = scenes.preset(scene.presetId)!
    const ws = core.workspaces.get(presetKey(scene.presetId))
    // Inpainting keeps the picture's own size: the preset's or the scene's would stretch it.
    const masked = ws.source?.maskPath && existsSync(ws.source.path) ? await imageSize(readFileSync(ws.source.path)) : null
    const size =
      masked?.width && masked.height
        ? fitResolution(masked.width, masked.height)
        : scene.width && scene.height
          ? { width: scene.width, height: scene.height }
          : null
    const own: CharacterPrompt[] | undefined = scene.ownCharactersOn
      ? scene.ownCharacters.map((c, i, all) => ({
          ...(c.name ? { name: c.name } : {}),
          prompt: c.prompt,
          negativePrompt: c.negativePrompt,
          enabled: c.enabled && !!c.prompt.trim(),
          center: c.center ?? defaultCenter(i, all.length, !ws.params.model.startsWith('nai-diffusion-5-'))
        }))
      : undefined
    const job = snapshotWorkspace(ws, core.characters, core.fragments, {
      prompt: (joined) => scenePrompt(joined, scene.prompt),
      negative: (base) => sceneNegative(base, scene.negativePrompt),
      ...(own ? { characters: own } : {}),
      ...(size ? { size } : {}),
      ...(scene.ownCharactersOn ? { ownRefs: scene.ownCharacters.filter((c) => c.enabled && c.prompt.trim()).flatMap((c) => c.refs) } : {})
    }, core.refs, core.vibes)
    await core.queue.enqueue(job.base, count, {
      source: 'scene',
      label: `${preset.name} › ${scene.name}${ws.source?.maskPath ? ' (인페인팅)' : ''}`,
      ...(extra.turns ? { turns: extra.turns } : {}),
      sceneId: scene.id,
      make: job.make,
      onImage: () => {
        // A reservation is used up only when its image is saved; cancelled ones stay reserved.
        if (fromReservation) scenes.reserve(scene.id, -1)
        changed(scene.presetId)
      }
    })
  }

  app.get('/api/scene-presets/:id', (c) => {
    const v = view(Number(c.req.param('id')))
    return v ? c.json(v) : c.json({ error: '프리셋을 찾을 수 없습니다' }, 404)
  })

  app.post('/api/scene-presets', async (c) => {
    const b = (await c.req.json()) as { folderId?: unknown; name?: unknown }
    try {
      const p = core.changeTree('scene_preset', () =>
        scenes.createPreset(Number.isInteger(b.folderId) ? (b.folderId as number) : null, typeof b.name === 'string' ? b.name : '', core.workspaces.get('main'))
      )
      return c.json(p)
    } catch (err) {
      return c.json(fail(err) ?? { error: 'error' }, 400)
    }
  })

  app.put('/api/scene-presets/:id', async (c) => {
    const b = (await c.req.json()) as { name?: unknown }
    try {
      const p = core.changeTree('scene_preset', () => scenes.renamePreset(Number(c.req.param('id')), typeof b.name === 'string' ? b.name : ''))
      return c.json(p)
    } catch (err) {
      return c.json(fail(err) ?? { error: 'error' }, 400)
    }
  })

  app.delete('/api/scene-presets/:id', (c) => {
    core.changeTree('scene_preset', () => scenes.deletePreset(Number(c.req.param('id'))))
    return c.json({ ok: true })
  })

  /** "현재 메인 프롬프트 불러오기": copies the Main prompt, characters and parameters into the preset. */
  app.post('/api/scene-presets/:id/import-main', (c) => {
    const id = Number(c.req.param('id'))
    if (!scenes.preset(id)) return c.json({ error: '프리셋을 찾을 수 없습니다' }, 404)
    const ws = core.workspaces.put(presetKey(id), core.workspaces.get('main'))
    core.events.emit({ type: 'workspace', key: presetKey(id) })
    return c.json(ws)
  })

  app.post('/api/scene-presets/:id/reserve-all', async (c) => {
    const id = Number(c.req.param('id'))
    const b = (await c.req.json().catch(() => ({}))) as { delta?: unknown; sceneIds?: unknown }
    const ids = Array.isArray(b.sceneIds) ? b.sceneIds.filter((x): x is number => Number.isInteger(x)) : scenes.scenes(id).map((s) => s.id)
    scenes.reserveMany(ids, typeof b.delta === 'number' ? b.delta : 1)
    changed(id)
    return c.json({ ok: true })
  })

  /** Sets the chosen scenes' reservations to one number. */
  app.post('/api/scene-presets/:id/set-reservations', async (c) => {
    const id = Number(c.req.param('id'))
    const b = (await c.req.json().catch(() => ({}))) as { count?: unknown; sceneIds?: unknown }
    if (typeof b.count !== 'number' || !Number.isFinite(b.count)) return c.json({ error: '장 수를 넣으세요' }, 400)
    scenes.setReservations(presetScenes(id, ids(b.sceneIds)), b.count)
    changed(id)
    return c.json({ ok: true })
  })

  app.post('/api/scene-presets/:id/clear-reservations', async (c) => {
    const id = Number(c.req.param('id'))
    const b = (await c.req.json().catch(() => ({}))) as { sceneIds?: unknown }
    const ids = Array.isArray(b.sceneIds) ? b.sceneIds.filter((x): x is number => Number.isInteger(x)) : scenes.scenes(id).map((s) => s.id)
    scenes.clearReservations(ids)
    changed(id)
    return c.json({ ok: true })
  })

  /** Find and replace in every scene prompt and negative of the preset. Returns how many places changed. */
  app.post('/api/scene-presets/:id/replace', async (c) => {
    const id = Number(c.req.param('id'))
    const b = (await c.req.json()) as { find?: unknown; replace?: unknown }
    if (typeof b.find !== 'string' || !b.find) return c.json({ error: '찾을 글자를 넣으세요' }, 400)
    const find = b.find
    const to = typeof b.replace === 'string' ? b.replace : ''
    let count = 0
    for (const s of scenes.scenes(id)) {
      const n = s.prompt.split(find).length - 1 + (s.negativePrompt.split(find).length - 1)
      if (!n) continue
      count += n
      scenes.updateScene(s.id, { prompt: s.prompt.split(find).join(to), negativePrompt: s.negativePrompt.split(find).join(to) })
    }
    if (count) changed(id)
    return c.json({ count })
  })

  /** Queues every reserved image of the preset. Scenes that already have a job are skipped. */
  app.post('/api/scene-presets/:id/generate', async (c) => {
    const id = Number(c.req.param('id'))
    const todo = scenes.scenes(id).filter((s) => s.reserved > 0 && !core.queue.sceneBusy(s.id))
    if (!todo.length) return c.json({ error: '예약된 장이 없습니다' }, 400)
    // "한 장씩 돌아가며": the preset's scene jobs take turns, one image each.
    const turns = core.settings.get().sceneTurns ? `preset:${id}` : undefined
    try {
      for (const s of todo) await enqueueScene(s, s.reserved, true, turns ? { turns } : {})
    } catch (err) {
      changed(id)
      return c.json({ error: (err as Error).message }, 400)
    }
    changed(id)
    return c.json({ queued: todo.reduce((n, s) => n + s.reserved, 0) })
  })

  app.post('/api/scenes', async (c) => {
    const b = (await c.req.json()) as { presetId?: unknown; name?: unknown; afterId?: unknown }
    try {
      const s = core.changeTree('scene_preset', () =>
        scenes.createScene(Number(b.presetId), typeof b.name === 'string' ? b.name : '', Number.isInteger(b.afterId) ? (b.afterId as number) : undefined)
      )
      changed(s.presetId)
      return c.json(s)
    } catch (err) {
      return c.json(fail(err) ?? { error: 'error' }, 400)
    }
  })

  app.put('/api/scenes/:id', async (c) => {
    const id = Number(c.req.param('id'))
    const b = (await c.req.json()) as Partial<Scene>
    try {
      const s = core.changeTree('scene_preset', () => scenes.updateScene(id, {
        ...(typeof b.name === 'string' ? { name: b.name } : {}),
        ...(typeof b.prompt === 'string' ? { prompt: b.prompt } : {}),
        ...(typeof b.negativePrompt === 'string' ? { negativePrompt: b.negativePrompt } : {}),
        ...('width' in b ? { width: typeof b.width === 'number' ? b.width : null } : {}),
        ...('height' in b ? { height: typeof b.height === 'number' ? b.height : null } : {}),
        ...(typeof b.ownCharactersOn === 'boolean' ? { ownCharactersOn: b.ownCharactersOn } : {}),
        ...(Array.isArray(b.ownCharacters) ? { ownCharacters: b.ownCharacters } : {})
      }))
      changed(s.presetId)
      return c.json(s)
    } catch (err) {
      return c.json(fail(err) ?? { error: 'error' }, 400)
    }
  })

  app.post('/api/scenes/:id/duplicate', (c) => {
    try {
      const s = core.changeTree('scene_preset', () => scenes.duplicateScene(Number(c.req.param('id'))))
      changed(s.presetId)
      return c.json(s)
    } catch (err) {
      return c.json(fail(err) ?? { error: 'error' }, 400)
    }
  })

  app.post('/api/scenes/:id/move', async (c) => {
    const b = (await c.req.json()) as { beforeId?: unknown }
    const s = scenes.scene(Number(c.req.param('id')))
    if (!s) return c.json({ error: '씬을 찾을 수 없습니다' }, 404)
    scenes.moveScene(s.id, Number.isInteger(b.beforeId) ? (b.beforeId as number) : null)
    changed(s.presetId)
    return c.json({ ok: true })
  })

  /** Copies the scene's settings into another preset, or moves the scene there with its images. */
  app.post('/api/scenes/:id/transfer', async (c) => {
    const b = (await c.req.json()) as { presetId?: unknown; move?: unknown }
    const s = scenes.scene(Number(c.req.param('id')))
    if (!s) return c.json({ error: '씬을 찾을 수 없습니다' }, 404)
    if (!Number.isInteger(b.presetId) || !scenes.preset(b.presetId as number)) return c.json({ error: '프리셋을 찾을 수 없습니다' }, 404)
    const target = b.presetId as number
    if (b.move === true && core.queue.sceneBusy(s.id)) return c.json({ error: '생성 중인 씬은 옮길 수 없습니다. 끝난 뒤에 다시 하세요.' }, 400)
    try {
      const out = core.changeTree('scene_preset', () =>
        b.move === true ? scenes.moveToPreset(s.id, target) : scenes.createScene(target, s.name, undefined, s)
      )
      changed(s.presetId)
      changed(target)
      return c.json(out)
    } catch (err) {
      return c.json(fail(err) ?? { error: 'error' }, 400)
    }
  })

  app.delete('/api/scenes/:id', (c) => {
    const s = scenes.scene(Number(c.req.param('id')))
    if (s) {
      core.queue.cancelScene(s.id)
      scenes.deleteScene(s.id)
      changed(s.presetId)
    }
    return c.json({ ok: true })
  })

  app.post('/api/scenes/:id/reserve', async (c) => {
    const b = (await c.req.json()) as { delta?: unknown }
    const s = scenes.reserve(Number(c.req.param('id')), typeof b.delta === 'number' ? b.delta : 1)
    if (s) changed(s.presetId)
    return c.json(s)
  })

  /** One image right now, without touching the reservation. */
  app.post('/api/scenes/:id/generate-one', async (c) => {
    const s = scenes.scene(Number(c.req.param('id')))
    if (!s) return c.json({ error: '씬을 찾을 수 없습니다' }, 404)
    try {
      await enqueueScene(s, 1, false)
      changed(s.presetId)
      return c.json({ ok: true })
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400)
    }
  })

  app.get('/api/scenes/:id/images', (c) => c.json(core.images.forScene(Number(c.req.param('id')), c.req.query('favorites') === '1')))

  app.post('/api/scenes/:id/open-folder', async (c) => {
    const id = Number(c.req.param('id'))
    if (!scenes.scene(id)) return c.json({ error: '씬을 찾을 수 없습니다' }, 404)
    if (!core.desktop) return c.json({ error: '데스크톱 앱에서만 쓸 수 있습니다' }, 400)
    const dir = scenes.dirOf(id)
    mkdirSync(dir, { recursive: true })
    await core.desktop.openFolder(dir)
    return c.json({ ok: true })
  })
}
