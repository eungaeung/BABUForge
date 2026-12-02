import { DEFAULT_PARAMS, sanitizeCenter, sanitizeParams, type GenerationParams } from './nai/params'
import { stripComments } from './nai/presets'
import { sanitizeSource, type ImageSource } from './references'

/**
 * A workspace is everything the prompt panel edits: named prompt blocks, the negative, which
 * library characters are on, and the generation parameters. The Main mode has one; each scene
 * preset will have its own with the same shape.
 */

export interface PromptBlock {
  id: string
  /** User label such as 작가 / 퀄리티 / 메인. */
  name: string
  text: string
  enabled: boolean
  collapsed: boolean
}

export type WorkspaceParams = Omit<GenerationParams, 'prompt' | 'negativePrompt' | 'characters' | 'references' | 'source' | 'vibes'>

export interface Workspace {
  blocks: PromptBlock[]
  negativePrompt: string
  negativeCollapsed: boolean
  /** Library character ids that are on, in send order. */
  characterIds: number[]
  /** Library reference ids that are on (references linked to on-characters are added when sending). */
  referenceIds: number[]
  /** Vibe ids that are on (V4.5). */
  vibeIds: number[]
  /** Character positions by card id, used when `params.useCoords` is on. */
  positions: Record<string, { x: number; y: number }>
  /** Image-to-image / inpainting source. */
  source?: ImageSource
  params: WorkspaceParams
}

let counter = 0
export function newBlockId(): string {
  counter = (counter + 1) % 1_000_000
  return `b${Date.now().toString(36)}${counter.toString(36)}`
}

export function newBlock(name = '', text = ''): PromptBlock {
  return { id: newBlockId(), name, text, enabled: true, collapsed: false }
}

const { prompt: _p, negativePrompt: _n, characters: _c, references: _r, source: _s, vibes: _v, ...DEFAULT_WS_PARAMS } = DEFAULT_PARAMS

export const DEFAULT_WORKSPACE: Workspace = {
  blocks: [{ id: 'main', name: '메인', text: '', enabled: true, collapsed: false }],
  negativePrompt: '',
  negativeCollapsed: false,
  characterIds: [],
  referenceIds: [],
  vibeIds: [],
  positions: {},
  params: DEFAULT_WS_PARAMS
}

/**
 * Joins enabled blocks with ", ". Comment lines are removed per block first, so a `#` line at the
 * end of one block cannot swallow the next block after joining.
 */
export function joinBlocks(blocks: PromptBlock[]): string {
  return blocks
    .filter((b) => b.enabled)
    .map((b) => stripComments(b.text).trim().replace(/^[\s,]+|[\s,]+$/g, ''))
    .filter(Boolean)
    .join(', ')
}

function sanitizePositions(input: unknown, snap: boolean): Record<string, { x: number; y: number }> {
  const out: Record<string, { x: number; y: number }> = {}
  if (!input || typeof input !== 'object') return out
  for (const [k, v] of Object.entries(input as Record<string, unknown>).slice(0, 200)) {
    const c = sanitizeCenter(v, snap)
    if (/^\d+$/.test(k) && c) out[k] = c
  }
  return out
}

export function sanitizeWorkspace(input: unknown): Workspace {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const blocksIn = Array.isArray(o.blocks) ? o.blocks : []
  const seen = new Set<string>()
  const blocks: PromptBlock[] = []
  for (const raw of blocksIn.slice(0, 50)) {
    const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    let id = typeof b.id === 'string' && b.id ? b.id.slice(0, 40) : newBlockId()
    if (seen.has(id)) id = newBlockId()
    seen.add(id)
    blocks.push({
      id,
      name: typeof b.name === 'string' ? b.name.slice(0, 40) : '',
      text: typeof b.text === 'string' ? b.text : '',
      enabled: typeof b.enabled === 'boolean' ? b.enabled : true,
      collapsed: typeof b.collapsed === 'boolean' ? b.collapsed : false
    })
  }
  const ids = Array.isArray(o.characterIds) ? o.characterIds.filter((x): x is number => Number.isInteger(x)) : []
  const refIds = Array.isArray(o.referenceIds) ? o.referenceIds.filter((x): x is number => Number.isInteger(x)) : []
  const vibeIds = Array.isArray(o.vibeIds) ? o.vibeIds.filter((x): x is number => Number.isInteger(x)) : []
  const source = sanitizeSource(o.source)
  const { prompt: _a, negativePrompt: _b, characters: _d, references: _e, source: _f, vibes: _g, ...params } = sanitizeParams({ ...(o.params as object) })
  return {
    blocks: blocks.length ? blocks : DEFAULT_WORKSPACE.blocks,
    negativePrompt: typeof o.negativePrompt === 'string' ? o.negativePrompt : '',
    negativeCollapsed: o.negativeCollapsed === true,
    characterIds: [...new Set(ids)],
    referenceIds: [...new Set(refIds)],
    vibeIds: [...new Set(vibeIds)].slice(0, 16),
    positions: sanitizePositions(o.positions, !params.model.startsWith('nai-diffusion-5-')),
    ...(source ? { source } : {}),
    params
  }
}
