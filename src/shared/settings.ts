import { DEFAULT_IMAGE_MENU, sanitizeImageMenu, type ImageMenuEntry } from './image-menu'
import { sanitizeShortcuts, type ShortcutOverrides } from './shortcuts'

/** App settings shared by core and renderer. Stored as one JSON row per key. */

export type ThemeMode = 'system' | 'light' | 'dark'

/** Colour themes built on the brand colours, pink and green. */
export const ACCENT_THEMES = [
  { id: 'blossom', label: '벚꽃', note: '분홍 주색 · 초록 보조' },
  { id: 'meadow', label: '풀잎', note: '초록 주색 · 분홍 보조' },
  { id: 'cherry', label: '체리', note: '붉은 분홍 · 연두' },
  { id: 'vivid', label: '선명', note: '채도 높게' },
  { id: 'pastel', label: '파스텔', note: '밝고 연하게' },
  { id: 'dusty', label: '차분', note: '채도 낮게' }
] as const
export type AccentTheme = (typeof ACCENT_THEMES)[number]['id']

/** One NovelAI account (its token is stored encrypted on its own). */
export interface AccountInfo {
  id: string
  label: string
}

export interface AppSettings {
  theme: ThemeMode
  /** Colour theme (accent colours). */
  accentTheme: AccentTheme
  /** Root folder for images from the Basic part. Empty = default under Pictures. */
  basicSaveDir: string
  /** Root folder for scene images. Empty = default under Pictures. */
  sceneSaveDir: string
  /** Refuse any request that is not free (Opus free range / V5 gauge). */
  freeOnly: boolean
  /** Random delay between consecutive generations, in milliseconds. */
  delayMinMs: number
  delayMaxMs: number
  /** Show intermediate frames while generating. */
  streamPreview: boolean
  /** File format for generated images. NovelAI sends PNG; WebP is converted with the data kept in EXIF. */
  saveFormat: 'png' | 'webp'
  /** WebP quality 1–100 (100 = lossless). */
  saveQuality: number
  /**
   * WebP images with a transparent background are saved lossless whatever the quality. Lossy WebP
   * leaves noise in the colours hidden under clear pixels, which shows when the image is inpainted.
   */
  webpTransparentLossless: boolean
  /**
   * Generated images are saved without their generation data (prompt, settings, seed): no PNG text,
   * no WebP EXIF, nothing hidden in the alpha channel. The app keeps a copy for its own viewer.
   */
  stripMetadata: boolean
  /** Keep the prompt and settings in files written by "다른 이름으로 저장" and zip export. */
  exportKeepMeta: boolean
  /** Extra folders listed with the Main save folder in the Library. One of them can be the save target. */
  mainFolders: string[]
  /** Short break: every `breakShortEvery` images, rest `breakShortSec` seconds. */
  breakShortOn: boolean
  breakShortEvery: number
  breakShortSec: number
  /** Long break: every `breakLongEvery` images, rest `breakLongMin` minutes. */
  breakLongOn: boolean
  breakLongEvery: number
  breakLongMin: number
  /** Timed break: every `breakTimedEveryMin` minutes of generating, rest `breakTimedMin` minutes. */
  breakTimedOn: boolean
  breakTimedEveryMin: number
  breakTimedMin: number
  /** Every wait and break varies by up to ± this percent. */
  delayJitterPct: number
  /** Stop for the day after this many generated images (resumes after local midnight). */
  dailyLimitOn: boolean
  dailyLimit: number
  /** NovelAI accounts and the one in use. */
  accounts: AccountInfo[]
  activeAccount: string
  /** When the V5 Opus gauge runs out, switch to another Opus account that still has it. */
  autoSwitch: boolean
  /** 교대 생성: each image on the next account, `rotateSec` ± `rotateJitterPct` % apart. */
  rotateOn: boolean
  /** Do not make an image again when one with exactly the same request exists. */
  blockDuplicates: boolean
  /** Tell about every finished image (in the app, or as a Windows notification behind other windows). */
  notifyEach: boolean
  /** Order and visibility of the image right-click menu. */
  imageMenu: ImageMenuEntry[]
  /** Keyboard shortcuts that differ from their default. */
  shortcuts: ShortcutOverrides
  /** Scene reservations: one image per scene in turn (true) or each scene's images in one go. */
  sceneTurns: boolean
  rotateSec: number
  rotateJitterPct: number
  /** MCP endpoint for AI tools (127.0.0.1 only). */
  mcpOn: boolean
  mcpPort: number
  /** Let MCP generation spend Anlas (otherwise only free requests go through). */
  mcpAllowPaid: boolean
  /** Look for a new version at start and every six hours (installed app only). */
  autoUpdate: boolean
  /** Windows notifications when a batch finishes or stops with an error (only while the app is not in front). */
  notifyDone: boolean
  notifyFail: boolean
  notifySound: boolean
  /** Whole-app zoom in percent. */
  uiScale: number
  /** Prompt editor font size in pixels. */
  promptFontSize: number
  /** Show help for what the mouse rests on. */
  helpTips: boolean
  /** The first-start guide was finished or skipped. */
  onboarded: boolean
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  accentTheme: 'blossom',
  basicSaveDir: '',
  sceneSaveDir: '',
  freeOnly: true,
  delayMinMs: 2000,
  delayMaxMs: 4000,
  streamPreview: true,
  saveFormat: 'png',
  saveQuality: 90,
  webpTransparentLossless: true,
  stripMetadata: false,
  exportKeepMeta: true,
  mainFolders: [],
  breakShortOn: false,
  breakShortEvery: 10,
  breakShortSec: 30,
  breakLongOn: false,
  breakLongEvery: 50,
  breakLongMin: 10,
  breakTimedOn: false,
  breakTimedEveryMin: 60,
  breakTimedMin: 5,
  delayJitterPct: 0,
  dailyLimitOn: false,
  dailyLimit: 500,
  accounts: [],
  activeAccount: '',
  autoSwitch: true,
  rotateOn: false,
  blockDuplicates: true,
  notifyEach: false,
  imageMenu: DEFAULT_IMAGE_MENU,
  shortcuts: {},
  sceneTurns: false,
  rotateSec: 10,
  rotateJitterPct: 20,
  mcpOn: false,
  mcpPort: 47110,
  mcpAllowPaid: false,
  autoUpdate: true,
  notifyDone: true,
  notifyFail: true,
  notifySound: false,
  uiScale: 100,
  promptFontSize: 13,
  helpTips: true,
  onboarded: false
}

/** Keeps only known keys with the right primitive type; anything else falls back to the default. */
export function sanitizeSettings(input: Partial<Record<keyof AppSettings, unknown>>): AppSettings {
  const out: AppSettings = { ...DEFAULT_SETTINGS }
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof AppSettings)[]) {
    const value = input[key]
    if (value === undefined) continue
    if (typeof value !== typeof DEFAULT_SETTINGS[key]) continue
    ;(out as unknown as Record<string, unknown>)[key] = value
  }
  if (!['system', 'light', 'dark'].includes(out.theme)) out.theme = DEFAULT_SETTINGS.theme
  if (!ACCENT_THEMES.some((t) => t.id === out.accentTheme)) out.accentTheme = DEFAULT_SETTINGS.accentTheme
  out.delayMinMs = Math.max(0, Math.round(out.delayMinMs))
  out.delayMaxMs = Math.max(out.delayMinMs, Math.round(out.delayMaxMs))
  if (out.saveFormat !== 'png' && out.saveFormat !== 'webp') out.saveFormat = 'png'
  out.saveQuality = Math.max(1, Math.min(100, Math.round(out.saveQuality)))
  const int = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, Math.round(v)))
  out.breakShortEvery = int(out.breakShortEvery, 1, 10000)
  out.breakShortSec = int(out.breakShortSec, 1, 3600)
  out.breakLongEvery = int(out.breakLongEvery, 1, 100000)
  out.breakLongMin = int(out.breakLongMin, 1, 600)
  out.breakTimedEveryMin = int(out.breakTimedEveryMin, 1, 1440)
  out.breakTimedMin = int(out.breakTimedMin, 1, 600)
  out.delayJitterPct = int(out.delayJitterPct, 0, 90)
  out.dailyLimit = int(out.dailyLimit, 1, 100000)
  out.mcpPort = int(out.mcpPort, 1024, 65535)
  out.rotateSec = int(out.rotateSec, 0, 3600)
  out.rotateJitterPct = int(out.rotateJitterPct, 0, 90)
  out.uiScale = int(out.uiScale, 70, 160)
  out.promptFontSize = int(out.promptFontSize, 10, 22)
  out.accounts = Array.isArray(out.accounts)
    ? out.accounts
        .filter((a): a is AccountInfo => !!a && typeof a === 'object' && typeof a.id === 'string' && /^[a-z0-9-]{1,40}$/.test(a.id) && typeof a.label === 'string')
        .map((a) => ({ id: a.id, label: a.label.slice(0, 40) }))
        .slice(0, 20)
    : []
  out.imageMenu = sanitizeImageMenu(out.imageMenu)
  out.shortcuts = sanitizeShortcuts(out.shortcuts)
  out.mainFolders = Array.isArray(out.mainFolders)
    ? [...new Set(out.mainFolders.filter((p): p is string => typeof p === 'string' && p.trim() !== '').map((p) => p.trim()))].slice(0, 50)
    : []
  return out
}
