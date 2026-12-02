/** Scene mode data shared by core and UI. */
import { sanitizeRefSettings, type RefSend } from './references'
import { sanitizeCenter } from './nai/params'

export interface OwnCharacter {
  name: string
  prompt: string
  negativePrompt: string
  enabled: boolean
  /** References kept inside this scene only (not in the reference library). */
  refs: RefSend[]
  /** Position when the preset has positions on. */
  center?: { x: number; y: number }
}

export interface Scene {
  id: number
  presetId: number
  name: string
  /** Appended on a new line after the preset's base prompt. */
  prompt: string
  /** Appended after the preset's negative. */
  negativePrompt: string
  /** Overrides the preset resolution when both are set. */
  width: number | null
  height: number | null
  /** When on, these cards are sent instead of the preset's character selection. */
  ownCharactersOn: boolean
  ownCharacters: OwnCharacter[]
  reserved: number
}

export interface SceneCard extends Scene {
  imageCount: number
  /** Newest image, for the card thumbnail. */
  coverImageId: number | null
  /** A queue job for this scene is waiting or running. */
  busy: boolean
}

export interface ScenePreset {
  id: number
  folderId: number | null
  name: string
}

export interface PresetView {
  preset: ScenePreset
  scenes: SceneCard[]
}

export function sanitizeOwnCharacters(input: unknown): OwnCharacter[] {
  if (!Array.isArray(input)) return []
  return input.slice(0, 32).map((raw) => {
    const c = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    return {
      name: typeof c.name === 'string' ? c.name : '',
      prompt: typeof c.prompt === 'string' ? c.prompt : '',
      negativePrompt: typeof c.negativePrompt === 'string' ? c.negativePrompt : '',
      enabled: typeof c.enabled === 'boolean' ? c.enabled : true,
      refs: Array.isArray(c.refs)
        ? c.refs
            .filter((r): r is { imagePath: string; settings: unknown } => !!r && typeof (r as { imagePath?: unknown }).imagePath === 'string')
            .slice(0, 16)
            .map((r) => ({ imagePath: r.imagePath, settings: sanitizeRefSettings(r.settings) }))
        : [],
      // Free positions are kept; V4.5 snaps them to the grid when the payload is built.
      ...((): { center?: { x: number; y: number } } => {
        const center = sanitizeCenter(c.center, false)
        return center ? { center } : {}
      })()
    }
  })
}

/** Preset negative, then the scene negative. */
export function sceneNegative(base: string, scene: string): string {
  const b = base.trim().replace(/[\s,]+$/, '')
  const s = scene.trim().replace(/^[\s,]+/, '')
  return b && s ? `${b}, ${s}` : b || s
}

/** Base prompt, then the scene prompt on its own line. */
export function scenePrompt(base: string, scene: string): string {
  const b = base.trim().replace(/[\s,]+$/, '')
  const s = scene.trim().replace(/^[\s,]+/, '')
  if (!b) return s
  if (!s) return b
  return `${b},\n${s}`
}

const INVALID = /[<>:"/\\|?*\u0000-\u001f]/g
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i

/** A name that Windows accepts as one folder name. */
export function safeDirName(name: string): string {
  let s = name.replace(INVALID, '_').trim().replace(/[. ]+$/, '')
  if (!s) s = '_'
  if (RESERVED.test(s)) s = `_${s}`
  return s.slice(0, 120)
}
