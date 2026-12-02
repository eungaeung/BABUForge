import type { Db } from './db'
import type { CharactersRepo, FragmentsRepo } from './library-repos'
import type { RefsRepo } from './refs'
import type { VibesRepo } from './vibes'
import { vibesAllowed } from '@shared/vibes'
import { detailSize, type RefSend } from '@shared/references'
import { existsSync } from 'node:fs'
import { DEFAULT_WORKSPACE, joinBlocks, sanitizeWorkspace, type Workspace } from '@shared/workspace'
import { resolveFragments, type FragmentSource } from '@shared/fragments'
import { defaultCenter, type CharacterPrompt, type GenerationParams } from '@shared/nai/params'

export class WorkspaceRepo {
  constructor(private readonly db: Db) {}

  get(key: string): Workspace {
    const row = this.db.prepare('SELECT data FROM workspaces WHERE key = ?').get(key) as { data: string } | undefined
    if (!row) return structuredClone(DEFAULT_WORKSPACE)
    try {
      return sanitizeWorkspace(JSON.parse(row.data))
    } catch {
      return structuredClone(DEFAULT_WORKSPACE)
    }
  }

  put(key: string, ws: unknown): Workspace {
    const clean = sanitizeWorkspace(ws)
    this.db
      .prepare(
        'INSERT INTO workspaces (key, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at'
      )
      .run(key, JSON.stringify(clean), Date.now())
    return clean
  }
}

export interface WorkspaceJob {
  /** Unresolved values; model, size and steps are what the cost guard needs. */
  base: GenerationParams
  /** Resolves fragments again for each image (random picks differ per image). */
  make: () => GenerationParams
}

/**
 * Freezes a workspace for the queue: character texts and fragment contents are copied now, so
 * editing the library while the job waits does not change it. Sequential `<*name>` counters
 * stay live so consecutive images keep advancing. Throws if a fragment name does not exist.
 */
export interface SnapshotOverrides {
  /** Replaces the joined block text (scenes add their own line). */
  prompt?: (joined: string) => string
  negative?: (base: string) => string
  /** Sent instead of the workspace's library characters. */
  characters?: CharacterPrompt[]
  size?: { width: number; height: number }
  /** Scene-only references (from scene-only characters), sent instead of character links. */
  ownRefs?: RefSend[]
}

export function snapshotWorkspace(
  ws: Workspace,
  characters: CharactersRepo,
  fragments: FragmentsRepo,
  overrides: SnapshotOverrides = {},
  refs?: RefsRepo,
  vibeRepo?: VibesRepo
): WorkspaceJob {
  const chars: CharacterPrompt[] =
    overrides.characters ??
    characters.getMany(ws.characterIds).map((c, i, all) => ({
      cardId: c.id,
      name: c.name,
      prompt: c.prompt,
      negativePrompt: c.negativePrompt,
      enabled: true,
      ...(ws.params.useCoords ? { center: ws.positions[String(c.id)] ?? defaultCenter(i, all.length, !ws.params.model.startsWith('nai-diffusion-5-')) } : {})
    }))
  const contents = new Map(fragments.all().map((f) => [f.name.toLowerCase(), f.content]))
  const joined = joinBlocks(ws.blocks)
  const prompt = overrides.prompt ? overrides.prompt(joined) : joined

  // References: those switched on, plus the ones linked to switched-on characters (or a scene's own).
  const references: RefSend[] = []
  if (refs) {
    const ids = new Set(ws.referenceIds)
    if (!overrides.characters) for (const cid of ws.characterIds) for (const rid of refs.linksOf(cid)) ids.add(rid)
    for (const item of refs.getMany([...ids])) {
      const path = refs.imagePath(item.id)
      if (path && existsSync(path)) references.push({ imagePath: path, settings: item.settings })
    }
  }
  for (const r of overrides.ownRefs ?? []) if (existsSync(r.imagePath)) references.push(r)
  if (ws.source && !existsSync(ws.source.path)) throw new Error('I2I 소스 이미지 파일을 찾을 수 없습니다')
  if (ws.source?.maskPath && !existsSync(ws.source.maskPath)) throw new Error('인페인팅 마스크 파일을 찾을 수 없습니다')

  const vibes = vibeRepo && vibesAllowed(ws.params.model) ? vibeRepo.sends(ws.vibeIds) : []
  const base: GenerationParams = {
    ...ws.params,
    ...(references.length ? { references } : {}),
    ...(vibes.length ? { vibes } : {}),
    ...(ws.source ? { source: ws.source } : {}),
    ...(overrides.size ?? {}),
    // 세부 인페인트 draws the region at its own enlarged size.
    ...(ws.source?.region && ws.source.maskPath ? detailSize(ws.source.region.w, ws.source.region.h) : {}),
    prompt,
    negativePrompt: overrides.negative ? overrides.negative(ws.negativePrompt) : ws.negativePrompt,
    characters: chars.filter((c) => c.enabled)
  }

  // Dry run to catch unknown names before anything is queued.
  const dry: FragmentSource = { contents, nextIndex: () => 0 }
  const missing = new Set<string>()
  for (const text of [prompt, base.negativePrompt, ...chars.flatMap((c) => [c.prompt, c.negativePrompt])]) {
    for (const m of resolveFragments(text, dry).missing) missing.add(m)
  }
  if (missing.size) throw new Error(`없는 조각이 있습니다: ${[...missing].map((m) => `<${m}>`).join(', ')}`)

  const live: FragmentSource = { contents, nextIndex: (name) => fragments.advance(name) }
  const r = (text: string): string => resolveFragments(text, live).text
  return {
    base,
    make: () => ({
      ...base,
      prompt: r(prompt),
      negativePrompt: r(base.negativePrompt),
      characters: base.characters.map((c) => ({ ...c, prompt: r(c.prompt), negativePrompt: r(c.negativePrompt) }))
    })
  }
}
