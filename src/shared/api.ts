import type { AppSettings } from './settings'
import type { Subscription } from './nai/cost'
import type { GenerationParams } from './nai/params'
import type { TreeKind } from './tree'
import type { EditorStatus } from './editor'

/** Shapes exchanged between the renderer and the local core server. */

export interface HealthResponse {
  ok: true
  version: string
  schemaVersion: number
}

export type TokenStatus = 'none' | 'ok' | 'locked' | 'corrupt'

export interface AccountResponse {
  tokenStatus: TokenStatus
  /** Last 4 characters only, for display. */
  tokenHint?: string
  /** Last subscription read, if any. */
  subscription?: Subscription
  subscriptionError?: string
  /** All accounts; the one in use has `active`. */
  accounts?: AccountSummary[]
}

export interface AccountSummary {
  id: string
  label: string
  active: boolean
  tokenStatus: TokenStatus
  tokenHint?: string
  /** Last subscription read for this account, if any. */
  subscription?: Subscription
}

export type SettingsResponse = AppSettings

export type ImageSource = 'basic' | 'scene' | 'upscale' | 'external' | 'edited'

export interface ImageRecord {
  id: number
  path: string
  source: ImageSource
  createdAt: number
  model: string | null
  seed: number | null
  width: number
  height: number
  params: GenerationParams | null
  favorite: boolean
  sceneId: number | null
}

export interface FsRoot {
  kind: 'main' | 'scene' | 'external'
  label: string
  path: string
  exists: boolean
  /** Main folders: new Main images are saved here (in dated subfolders). */
  saveTarget?: boolean
  /** The built-in default folder cannot be removed from the list. */
  builtIn?: boolean
}

export interface FsTreeNode {
  name: string
  path: string
  /** Images in this folder and all folders below it. */
  count: number
  hasChildren: boolean
}

export interface FsEntry {
  path: string
  name: string
  size: number
  mtime: number
  /** The library record, when the app knows this file. */
  record: ImageRecord | null
}

export interface FsListing {
  path: string
  /** Null at a root. */
  parent: string | null
  dirs: { name: string; path: string }[]
  files: FsEntry[]
}

export interface LibraryQuery {
  sources?: ImageSource[]
  favorite?: boolean
  /** Epoch ms; only images created at or after this. */
  since?: number
  model?: string
  text?: string
  shape?: 'portrait' | 'landscape' | 'square'
  /** Character cards (ids): images with any of them, or with all of them. */
  characters?: number[]
  charactersAll?: boolean
  order?: 'newest' | 'oldest'
  limit?: number
  offset?: number
}

export interface QueueJob {
  id: number
  label: string
  source: ImageSource
  sceneId?: number
  total: number
  done: number
  status: 'pending' | 'running' | 'done' | 'cancelled' | 'failed'
  error?: string
  /** Temporary state such as a retry wait. */
  note?: string
  /** A break or daily-limit wait ends at this time (ms). */
  waitUntil?: number
  /** The current wait is a break that can be skipped. */
  skippable?: boolean
}

export interface GenerateRequest {
  params: GenerationParams
  count: number
}

export type CoreEvent =
  | { type: 'settings'; settings: AppSettings }
  | { type: 'account'; account: AccountResponse }
  | { type: 'queue'; jobs: QueueJob[] }
  | { type: 'progress'; jobId: number; step: number; steps: number; preview?: string }
  | { type: 'image'; image: ImageRecord }
  | { type: 'imageUpdated'; image: ImageRecord }
  | { type: 'imageRemoved'; id: number }
  /** Folders or items of this kind changed; refetch the tree. */
  | { type: 'tree'; kind: TreeKind }
  /** Scene presets or scenes changed (names, reservations, images); refetch the open preset. */
  | { type: 'scenes'; presetId?: number }
  | { type: 'notice'; level: 'info' | 'error'; message: string }
  /** Many images changed at once (bulk delete); refetch lists. */
  | { type: 'imagesChanged' }
  | { type: 'editor'; status: EditorStatus }
  /** A workspace was saved; editors showing it reload unless they hold unsaved edits. */
  | { type: 'workspace'; key: string }
  | { type: 'mcp'; state: McpState }
  | { type: 'update'; state: UpdateState }

export const CORE_EVENT_TYPES: CoreEvent['type'][] = ['settings', 'account', 'queue', 'progress', 'image', 'imageUpdated', 'imageRemoved', 'tree', 'scenes', 'notice', 'imagesChanged', 'editor', 'workspace', 'mcp', 'update']

/** The MCP endpoint as Settings shows it. */
export interface McpState {
  on: boolean
  running: boolean
  port: number
  url: string
  key: string
  error?: string
}

/** App update state (GitHub Releases). */
export interface UpdateState {
  /** Only installed (packaged) builds update themselves. */
  supported: boolean
  current: string
  checking?: boolean
  lastChecked?: number
  /** A newer version was found (it downloads in the background). */
  available?: { version: string; notes?: string }
  /** Download percent while downloading. */
  downloading?: number
  /** This version is downloaded and installs on restart. */
  ready?: string
  error?: string
}
