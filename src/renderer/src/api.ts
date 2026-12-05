import { CORE_EVENT_TYPES, type FsListing, type FsRoot, type LibraryQuery, type AccountResponse, type CoreEvent, type HealthResponse, type ImageRecord, type ImageSource, type QueueJob } from '@shared/api'
import type { AppSettings } from '@shared/settings'
import type { Workspace } from '@shared/workspace'
import type { ParsedMetadata } from '@shared/nai/metadata'
import type { PresetView, Scene, ScenePreset } from '@shared/scenes'
import type { EditorJob, EditorOptions, EditorStatus } from '@shared/editor'
import type { ReferenceItem, RefSettings } from '@shared/references'
import type { EaeFolderCheck, Nais3ImportOptions, Nais3ImportReport, Nais3Summary } from '@shared/nais3-import'
import type { DropPosition, FolderColor, NodeRef, TreeData, TreeFolder, TreeKind } from '@shared/tree'
import type { CharacterCard, CharacterInput, Fragment, FragmentInput } from '@shared/library-items'
import type { FragmentSuggestion, TagSuggestion, TokenCount } from '@shared/prompt-suggest'
import type { VibeItem } from '@shared/vibes'
import type { McpState, UpdateState } from '@shared/api'
import type { DirectorTool } from '@shared/nai/cost'

const { apiBase, apiKey } = window.babu

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message)
  }
}

/** Raw-body upload; extra headers carry names and options. */
async function upload<T>(path: string, body: Blob, headers: Record<string, string>): Promise<T> {
  const res = await fetch(`${apiBase}${path}`, {
    method: 'POST',
    headers: { 'x-babu-key': apiKey, 'content-type': 'application/octet-stream', ...headers },
    body
  })
  const out = (await res.json()) as T & { error?: string }
  if (!res.ok) throw new ApiError(out.error ?? res.statusText, res.status)
  return out
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${apiBase}${path}`, {
    method,
    headers: {
      'x-babu-key': apiKey,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {})
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    let message = text || res.statusText
    try {
      message = (JSON.parse(text) as { error?: string }).error ?? message
    } catch {
      // Plain-text error body.
    }
    throw new ApiError(message, res.status)
  }
  return (await res.json()) as T
}

export const api = {
  health: () => request<HealthResponse>('GET', '/api/health'),
  getSettings: () => request<AppSettings>('GET', '/api/settings'),
  updateSettings: (patch: Partial<AppSettings>) => request<AppSettings>('PUT', '/api/settings', patch),
  getAccount: () => request<AccountResponse>('GET', '/api/account'),
  refreshAccount: () => request<AccountResponse>('POST', '/api/account/refresh'),
  setToken: (token: string) => request<AccountResponse>('PUT', '/api/account/token', { token }),
  clearToken: () => request<AccountResponse>('DELETE', '/api/account/token'),
  addAccount: (label: string, token: string) => request<AccountResponse>('POST', '/api/accounts', { label, token }),
  renameAccount: (id: string, label: string) => request<AccountResponse>('PUT', `/api/accounts/${encodeURIComponent(id)}`, { label }),
  activateAccount: (id: string) => request<AccountResponse>('POST', `/api/accounts/${encodeURIComponent(id)}/activate`),
  removeAccount: (id: string) => request<AccountResponse>('DELETE', `/api/accounts/${encodeURIComponent(id)}`),
  workspace: (key: string) => request<Workspace>('GET', `/api/workspace/${key}`),
  saveWorkspace: (key: string, ws: Workspace) => request<Workspace>('PUT', `/api/workspace/${key}`, ws),
  generate: (key: string, workspace: Workspace, count: number) =>
    request<QueueJob>('POST', '/api/generate', { key, workspace, count }),
  queue: () => request<QueueJob[]>('GET', '/api/queue'),
  cancel: (jobId?: number) => request<QueueJob[]>('POST', '/api/queue/cancel', jobId === undefined ? {} : { jobId }),
  clearQueue: () => request<QueueJob[]>('POST', '/api/queue/clear'),
  /** Without a source: every image, newest first. */
  images: (source?: ImageSource, before?: number) =>
    request<ImageRecord[]>(
      'GET',
      `/api/images?${new URLSearchParams({ ...(source ? { source } : {}), ...(before ? { before: String(before) } : {}) })}`
    ),
  removeImage: (id: number) => request<{ ok: true }>('DELETE', `/api/images/${id}`),
  metadataOf: (id: number) => request<ParsedMetadata>('GET', `/api/images/${id}/metadata`),
  /** Reads NovelAI metadata from a file dropped from outside. */
  parseMetadata: async (file: Blob): Promise<ParsedMetadata> => {
    const res = await fetch(`${apiBase}/api/metadata/parse`, {
      method: 'POST',
      headers: { 'x-babu-key': apiKey, 'content-type': 'application/octet-stream' },
      body: file
    })
    const body = (await res.json()) as ParsedMetadata & { error?: string }
    if (!res.ok) throw new ApiError(body.error ?? res.statusText, res.status)
    return body
  },
  copyImage: (id: number) => request<{ ok: true }>('POST', `/api/images/${id}/copy`),
  saveImageAs: (id: number) => request<{ ok: true; result: boolean }>('POST', `/api/images/${id}/save-as`),
  revealImage: (id: number) => request<{ ok: true }>('POST', `/api/images/${id}/reveal`),
  trashImage: (id: number) => request<{ ok: true; undo?: string }>('POST', `/api/images/${id}/trash`),
  /** Undoes a recent delete (the `undo` a trash call returned). */
  undoTrash: (batch: string) => request<{ restored: number }>('POST', `/api/undo-trash/${encodeURIComponent(batch)}`),
  favoriteImage: (id: number, favorite?: boolean) =>
    request<ImageRecord>('POST', `/api/images/${id}/favorite`, favorite === undefined ? {} : { favorite }),

  tree: (kind: TreeKind) => request<TreeData>('GET', `/api/tree/${kind}`),
  createFolder: (kind: TreeKind, parentId: number | null, name: string) =>
    request<TreeFolder>('POST', `/api/tree/${kind}/folders`, { parentId, name }),
  updateFolder: (kind: TreeKind, id: number, patch: { name?: string; color?: FolderColor | null; collapsed?: boolean }) =>
    request<TreeFolder>('PATCH', `/api/tree/${kind}/folders/${id}`, patch),
  deleteFolder: (kind: TreeKind, id: number) => request<{ ok: true }>('DELETE', `/api/tree/${kind}/folders/${id}`),
  moveNode: (kind: TreeKind, node: NodeRef, target: NodeRef | null, position: DropPosition) =>
    request<{ ok: true }>('POST', `/api/tree/${kind}/move`, { node, target, position }),
  collapseAll: (kind: TreeKind, collapsed: boolean) => request<{ ok: true }>('POST', `/api/tree/${kind}/collapse-all`, { collapsed }),

  character: (id: number) => request<CharacterCard>('GET', `/api/characters/${id}`),
  characters: (ids: number[]) => request<CharacterCard[]>('POST', '/api/characters/batch', { ids }),
  createCharacter: (input: CharacterInput) => request<CharacterCard>('POST', '/api/characters', input),
  updateCharacter: (id: number, patch: Partial<Omit<CharacterInput, 'folderId'>>) =>
    request<CharacterCard>('PUT', `/api/characters/${id}`, patch),
  deleteCharacter: (id: number) => request<{ ok: true }>('DELETE', `/api/characters/${id}`),
  /** Character picture from a library image, a known file or file bytes. */
  setCharacterImage: (id: number, input: { imageId?: number; path?: string } | Blob) =>
    input instanceof Blob
      ? upload<{ ok: true }>(`/api/characters/${id}/image`, input, {})
      : request<{ ok: true }>('POST', `/api/characters/${id}/image`, input),
  clearCharacterImage: (id: number) => request<{ ok: true }>('DELETE', `/api/characters/${id}/image`),

  fragment: (id: number) => request<Fragment>('GET', `/api/fragments/${id}`),
  createFragment: (input: FragmentInput) => request<Fragment>('POST', '/api/fragments', input),
  updateFragment: (id: number, patch: Partial<Omit<FragmentInput, 'folderId'>>) =>
    request<Fragment>('PUT', `/api/fragments/${id}`, patch),
  deleteFragment: (id: number) => request<{ ok: true }>('DELETE', `/api/fragments/${id}`),
  resetFragment: (id: number) => request<{ ok: true }>('POST', `/api/fragments/${id}/reset`),

  presetView: (id: number) => request<PresetView>('GET', `/api/scene-presets/${id}`),
  createPreset: (folderId: number | null, name: string) => request<ScenePreset>('POST', '/api/scene-presets', { folderId, name }),
  renamePreset: (id: number, name: string) => request<ScenePreset>('PUT', `/api/scene-presets/${id}`, { name }),
  deletePreset: (id: number) => request<{ ok: true }>('DELETE', `/api/scene-presets/${id}`),
  importMain: (id: number) => request<Workspace>('POST', `/api/scene-presets/${id}/import-main`),
  reserveAll: (presetId: number, delta: number, sceneIds?: number[]) =>
    request<{ ok: true }>('POST', `/api/scene-presets/${presetId}/reserve-all`, { delta, ...(sceneIds ? { sceneIds } : {}) }),
  clearReservations: (presetId: number, sceneIds?: number[]) =>
    request<{ ok: true }>('POST', `/api/scene-presets/${presetId}/clear-reservations`, sceneIds ? { sceneIds } : {}),
  generateReserved: (presetId: number) => request<{ queued: number }>('POST', `/api/scene-presets/${presetId}/generate`),
  createScene: (presetId: number, name: string, afterId?: number) =>
    request<Scene>('POST', '/api/scenes', { presetId, name, ...(afterId !== undefined ? { afterId } : {}) }),
  updateScene: (id: number, patch: Partial<Scene>) => request<Scene>('PUT', `/api/scenes/${id}`, patch),
  duplicateScene: (id: number) => request<Scene>('POST', `/api/scenes/${id}/duplicate`),
  replaceInScenes: (presetId: number, find: string, replace: string) => request<{ count: number }>('POST', `/api/scene-presets/${presetId}/replace`, { find, replace }),
  moveScene: (id: number, beforeId: number | null) => request<{ ok: true }>('POST', `/api/scenes/${id}/move`, { beforeId }),
  deleteScene: (id: number) => request<{ ok: true }>('DELETE', `/api/scenes/${id}`),
  reserveScene: (id: number, delta: number) => request<Scene>('POST', `/api/scenes/${id}/reserve`, { delta }),
  generateOne: (id: number) => request<{ ok: true }>('POST', `/api/scenes/${id}/generate-one`),
  sceneImages: (id: number, favoritesOnly = false) =>
    request<ImageRecord[]>('GET', `/api/scenes/${id}/images${favoritesOnly ? '?favorites=1' : ''}`),
  openSceneFolder: (id: number) => request<{ ok: true }>('POST', `/api/scenes/${id}/open-folder`),
  watchPreset: (presetId: number | null) => request<{ ok: true }>('POST', '/api/scene-presets/watch', { presetId }),
  syncPreset: (id: number) => request<{ added: number; removed: number; moved: number; message: string }>('POST', `/api/scene-presets/${id}/sync`),
  exportPreset: (id: number) => request<{ saved: boolean }>('POST', `/api/scene-presets/${id}/export`),
  /** New preset in `folderId`, or over / after the preset `presetId`. */
  importPreset: (data: unknown, folderId: number | null, into?: { mode: 'replace' | 'append'; presetId: number }) =>
    request<{ presetId: number }>('POST', '/api/scene-presets/import', { data, folderId, ...(into ?? {}) }),
  /** What changing the scene save folder to `path` ('' = default) would do. */
  sceneRootPreview: (path: string) =>
    request<{ root: string; scenes: number; elsewhere: number; filesToMove: number; existingFolders: number; existingImages: number }>(
      'POST',
      '/api/scene-root/preview',
      { path }
    ),
  /** Changes the scene save folder; with `move` existing scenes follow. */
  applySceneRoot: (path: string, move: boolean) => request<{ message: string; failed?: number }>('POST', '/api/scene-root/apply', { path, move }),
  syncAllPresets: () => request<{ added: number; removed: number; moved: number; message: string }>('POST', '/api/scene-presets/sync-all'),
  setReservations: (presetId: number, count: number, sceneIds?: number[]) =>
    request<{ ok: true }>('POST', `/api/scene-presets/${presetId}/set-reservations`, { count, ...(sceneIds ? { sceneIds } : {}) }),
  /** Copies a scene's settings to another preset, or moves the scene (with its images) there. */
  transferScene: (id: number, presetId: number, move: boolean) => request<{ id: number }>('POST', `/api/scenes/${id}/transfer`, { presetId, move }),
  zipScenes: (presetId: number, sceneIds?: number[]) =>
    request<{ saved: boolean; count: number }>('POST', `/api/scene-presets/${presetId}/zip`, sceneIds ? { sceneIds } : {}),
  bulkImages: (presetId: number, action: 'clear-favorites' | 'delete-unfavorited' | 'delete-all', sceneIds?: number[]) =>
    request<{ count: number; undo?: string }>('POST', `/api/scene-presets/${presetId}/bulk`, { action, ...(sceneIds ? { sceneIds } : {}) }),

  library: (q: LibraryQuery) => {
    const p = new URLSearchParams()
    if (q.sources?.length) p.set('sources', q.sources.join(','))
    if (q.favorite) p.set('favorite', '1')
    if (q.since) p.set('since', String(q.since))
    if (q.model) p.set('model', q.model)
    if (q.text) p.set('text', q.text)
    if (q.shape) p.set('shape', q.shape)
    if (q.characters?.length) p.set('characters', q.characters.join(','))
    if (q.charactersAll) p.set('charactersAll', '1')
    if (q.order) p.set('order', q.order)
    p.set('limit', String(q.limit ?? 120))
    p.set('offset', String(q.offset ?? 0))
    return request<{ items: ImageRecord[]; total: number }>('GET', `/api/library?${p}`)
  },
  libraryModels: () => request<string[]>('GET', '/api/library/models'),
  addToLibrary: async (file: File): Promise<ImageRecord> => {
    const res = await fetch(`${apiBase}/api/library/add`, {
      method: 'POST',
      headers: { 'x-babu-key': apiKey, 'x-file-name': encodeURIComponent(file.name), 'content-type': 'application/octet-stream' },
      body: file
    })
    const body = (await res.json()) as ImageRecord & { error?: string }
    if (!res.ok) throw new ApiError(body.error ?? res.statusText, res.status)
    return body
  },
  zipImages: (ids: number[]) => request<{ saved: boolean; count: number }>('POST', '/api/library/zip', { ids }),
  bulkLibrary: (ids: number[], action: 'favorite' | 'unfavorite' | 'trash') => request<{ count: number; undo?: string }>('POST', '/api/library/bulk', { ids, action }),
  zipPaths: (paths: string[]) => request<{ saved: boolean; count: number }>('POST', '/api/library/zip', { paths }),
  fsRoots: () => request<FsRoot[]>('GET', '/api/fs/roots'),
  fsTree: (path: string) => request<{ count: number; nodes: import('@shared/api').FsTreeNode[] }>('GET', `/api/fs/tree?path=${encodeURIComponent(path)}`),
  mainFolders: (action: 'add' | 'remove' | 'target', path: string) => request<FsRoot[]>('POST', '/api/fs/main-folders', { action, path }),
  fsList: (path: string) => request<FsListing>('GET', `/api/fs/list?path=${encodeURIComponent(path)}`),
  fsAction: (paths: string[], action: 'favorite' | 'unfavorite' | 'trash' | 'reveal' | 'copy' | 'save-as' | 'open-folder') =>
    request<{ count: number; undo?: string }>('POST', '/api/fs/action', { paths, action }),
  fsMetadata: (path: string) => request<ParsedMetadata>('POST', '/api/fs/metadata', { path }),
  editorStatus: () => request<EditorStatus>('GET', '/api/editor'),
  installEngine: () => request<EditorStatus>('POST', '/api/editor/install'),
  installRembg: () => request<EditorStatus>('POST', '/api/editor/rembg/install'),
  probeGpus: () => request<{ id: number; name: string }[]>('POST', '/api/editor/gpus'),
  /** A small square of `path` upscaled with the model, next to the square as it is. */
  upscalePreview: (path: string, opts: { model: string; scale: number; gpu: number }) =>
    request<{ before: string; after: string }>('POST', '/api/editor/preview', { path, ...opts }),
  installUpscaleModel: (id: string) => request<EditorStatus>('POST', `/api/editor/models/${encodeURIComponent(id)}`),
  expandInputs: (input: { imageIds?: number[]; sceneIds?: number[]; folders?: { path: string; recursive: boolean }[]; paths?: string[] }) =>
    request<string[]>('POST', '/api/editor/expand', input),
  pickFolder: () => request<{ path: string | null }>('POST', '/api/editor/pick-folder'),
  runEditor: (paths: string[], options: EditorOptions) => request<EditorJob[]>('POST', '/api/editor/run', { paths, options }),
  cancelEditor: (jobId?: number) => request<EditorStatus>('POST', '/api/editor/cancel', jobId === undefined ? {} : { jobId }),
  clearEditor: () => request<EditorStatus>('POST', '/api/editor/clear'),
  /** Saves a painted canvas next to (or apart from) its source, carrying the source's metadata. */
  savePainted: async (source: string, png: Blob, options: EditorOptions): Promise<{ path: string }> => {
    const res = await fetch(`${apiBase}/api/editor/save-image?source=${encodeURIComponent(source)}`, {
      method: 'POST',
      headers: { 'x-babu-key': apiKey, 'content-type': 'application/octet-stream', 'x-options': encodeURIComponent(JSON.stringify(options)) },
      body: png
    })
    const body = (await res.json()) as { path: string; error?: string }
    if (!res.ok) throw new ApiError(body.error ?? res.statusText, res.status)
    return body
  },
  revealOutput: (path: string) => request<{ ok: true }>('POST', '/api/editor/open-output', { path }),
  // ---- references ----
  ref: (id: number) => request<ReferenceItem>('GET', `/api/refs/${id}`),
  refs: (ids: number[]) => request<ReferenceItem[]>('POST', '/api/refs/batch', { ids }),
  refLinks: () => request<{ characterId: number; refId: number }[]>('GET', '/api/refs/links'),
  vibe: (id: number) => request<VibeItem>('GET', `/api/vibes/${id}`),
  skipBreak: () => request<{ ok: true }>('POST', '/api/queue/skip-break'),
  moveJob: (id: number, dir: -1 | 1) => request<QueueJob[]>('POST', `/api/queue/${id}/move`, { dir }),
  retryJob: (id: number) => request<QueueJob>('POST', `/api/queue/${id}/retry`),
  queueStats: () => request<{ avgImageMs: number | null; avgGapMs: number }>('GET', '/api/queue/stats'),
  exportBackup: () => request<{ saved: boolean; bytes: number }>('POST', '/api/backup/export'),
  restorePending: () => request<{ pending: boolean }>('GET', '/api/backup/pending'),
  stageRestore: (file: Blob) => upload<{ pending: true; createdAt: number; version: string }>('/api/backup/restore', file, {}),
  cancelRestore: () => request<{ pending: false }>('DELETE', '/api/backup/pending'),
  relaunch: () => request<{ ok: true }>('POST', '/api/app/relaunch'),
  exportDiagnostics: () => request<{ saved: boolean }>('POST', '/api/diagnostics/export'),
  fsMkdir: (parent: string, name: string) => request<{ path: string }>('POST', '/api/fs/mkdir', { parent, name }),
  fsRename: (path: string, name: string) => request<{ path: string }>('POST', '/api/fs/rename', { path, name }),
  fsMove: (paths: string[], target: string) =>
    request<{ moved: number; moves: { from: string; to: string }[]; note?: string }>('POST', '/api/fs/move', { paths, target }),
  /** Undoes an fsMove. */
  fsMoveBack: (moves: { from: string; to: string }[]) => request<{ moved: number }>('POST', '/api/fs/move-back', { moves }),
  /** Fonts added in the app (file names) and their data. */
  fonts: () => request<string[]>('GET', '/api/fonts'),
  fontData: async (file: string): Promise<ArrayBuffer> => {
    const res = await fetch(`${apiBase}/api/fonts/${encodeURIComponent(file)}`, { headers: { 'x-babu-key': apiKey } })
    if (!res.ok) throw new ApiError('글꼴을 불러오지 못했습니다', res.status)
    return res.arrayBuffer()
  },
  addFont: (data: Blob, name: string) => upload<{ file: string }>('/api/fonts', data, { 'x-file-name': encodeURIComponent(name) }),
  removeFont: (file: string) => request<{ ok: true }>('DELETE', `/api/fonts/${encodeURIComponent(file)}`),
  saveWorkFile: (name: string, data: Blob) => upload<{ saved: boolean }>('/api/editor/save-work', data, { 'x-file-name': encodeURIComponent(name) }),
  mcpState: () => request<McpState>('GET', '/api/mcp'),
  updateState: () => request<UpdateState>('GET', '/api/update'),
  checkUpdate: () => request<UpdateState>('POST', '/api/update/check'),
  installUpdate: () => request<{ ok: true }>('POST', '/api/update/install'),
  regenerateMcpKey: () => request<McpState>('POST', '/api/mcp/regenerate-key'),
  vibes: (ids: number[]) => request<VibeItem[]>('POST', '/api/vibes/batch', { ids }),
  createVibe: (file: Blob, name: string, folderId: number | null) =>
    upload<VibeItem>('/api/vibes', file, { 'x-file-name': encodeURIComponent(name), ...(folderId ? { 'x-folder-id': String(folderId) } : {}) }),
  vibeFromImage: (input: { imageId?: number; path?: string }) => request<VibeItem>('POST', '/api/vibes/from-image', input),
  updateVibe: (id: number, patch: { name?: string; strength?: number; infoExtracted?: number }) => request<VibeItem>('PUT', `/api/vibes/${id}`, patch),
  deleteVibe: (id: number) => request<{ ok: true }>('DELETE', `/api/vibes/${id}`),
  runDirector: (input: { path: string; tool: DirectorTool; prompt?: string; emotion?: string; defry?: number; options: EditorOptions }) =>
    request<{ path: string; cost: number }>('POST', '/api/director/run', input),
  suggestTags: (q: string, limit = 12) => request<TagSuggestion[]>('GET', `/api/prompt/suggest-tags?q=${encodeURIComponent(q)}&limit=${limit}`),
  suggestFragments: (q: string) => request<FragmentSuggestion[]>('GET', `/api/prompt/suggest-fragments?q=${encodeURIComponent(q)}`),
  /** `picks` and `mark` are for "최종 프롬프트": chosen options of random fragments, and pick markers in the texts. */
  countTokens: (
    workspace: Workspace,
    scene?: { prompt: string; negativePrompt: string; ownCharactersOn: boolean; ownCharacters: { prompt: string; negativePrompt: string; enabled: boolean }[] },
    picks?: { picks: Record<string, number>; mark: boolean }
  ) => request<TokenCount>('POST', '/api/prompt/count', { workspace, ...(scene ? { scene } : {}), ...(picks ?? {}) }),
  createRef: (file: Blob, name: string, folderId: number | null) =>
    upload<ReferenceItem>('/api/refs', file, { 'x-file-name': encodeURIComponent(name), ...(folderId ? { 'x-folder-id': String(folderId) } : {}) }),
  refFromImage: (input: { imageId?: number; path?: string }) => request<ReferenceItem>('POST', '/api/refs/from-image', input),
  updateRef: (id: number, patch: { name?: string; settings?: Partial<RefSettings> }) => request<ReferenceItem>('PUT', `/api/refs/${id}`, patch),
  deleteRef: (id: number) => request<{ ok: true }>('DELETE', `/api/refs/${id}`),
  characterRefs: (id: number) => request<number[]>('GET', `/api/characters/${id}/refs`),
  setCharacterRefs: (id: number, refIds: number[]) => request<number[]>('PUT', `/api/characters/${id}/refs`, { refIds }),
  sceneRefImage: (file: Blob, name: string) => upload<{ imagePath: string }>('/api/refs/scene-image', file, { 'x-file-name': encodeURIComponent(name) }),
  sourceFromImage: (input: { imageId?: number; path?: string }) => request<{ path: string; width: number; height: number }>('POST', '/api/sources/from-image', input),
  saveMask: (png: Blob) => upload<{ path: string }>('/api/masks', png, {}),
  previewNais3: (data: unknown) => request<Nais3Summary>('POST', '/api/import/nais3/preview', data),
  checkEaeFolders: (data: unknown, path: string) => request<EaeFolderCheck>('POST', '/api/import/nais3/eae-check', { data, path }),
  importNais3: (data: unknown, options: Nais3ImportOptions) =>
    request<Nais3ImportReport>('POST', '/api/import/nais3', { data, options })
}

/** URL usable in <img>. The key goes in the query because <img> cannot send headers. */
export function imageUrl(id: number): string {
  return `${apiBase}/api/images/${id}/file?key=${encodeURIComponent(apiKey)}`
}

/** Thumbnail width for an element `cssPx` wide on this screen, in steps of 128 (sharper on HiDPI). */
export function thumbWidth(cssPx: number): number {
  return Math.min(1600, Math.max(128, Math.ceil((cssPx * (window.devicePixelRatio || 1)) / 128) * 128))
}

/**
 * Small cached JPEG for grids. Pass `height` when the image is cropped to fill a box, so the
 * thumbnail covers both sides of the box at full sharpness.
 */
export function thumbUrl(id: number, width = 320, height = 0): string {
  return `${apiBase}/api/images/${id}/thumb?w=${width}${height ? `&h=${height}` : ''}&key=${encodeURIComponent(apiKey)}`
}

/** Thumbnail / full file by path (folder view of the library). */
export function fsThumbUrl(path: string, width = 320): string {
  return `${apiBase}/api/fs/thumb?w=${width}&path=${encodeURIComponent(path)}&key=${encodeURIComponent(apiKey)}`
}
export function fsFileUrl(path: string): string {
  return `${apiBase}/api/fs/file?path=${encodeURIComponent(path)}&key=${encodeURIComponent(apiKey)}`
}

export function vibeThumbUrl(id: number, width = 256): string {
  return `${apiBase}/api/vibes/${id}/thumb?w=${width}&key=${encodeURIComponent(apiKey)}`
}

/** Character picture; `token` (TreeItem.thumb) changes with the picture, so the cache follows. */
export function characterThumbUrl(id: number, token: string, width = 128): string {
  return `${apiBase}/api/characters/${id}/thumb?w=${width}&v=${encodeURIComponent(token)}&key=${encodeURIComponent(apiKey)}`
}

export function refThumbUrl(id: number, width = 256): string {
  return `${apiBase}/api/refs/${id}/thumb?w=${width}&key=${encodeURIComponent(apiKey)}`
}

/** Thumbnail of a file the app keeps (scene-only references, masks, I2I sources). */
export function appFileThumbUrl(path: string, width = 256): string {
  return `${apiBase}/api/app-file/thumb?w=${width}&path=${encodeURIComponent(path)}&key=${encodeURIComponent(apiKey)}`
}

/** Switches the app to a tab. */
export function goToTab(tab: 'main' | 'scene' | 'editor' | 'library' | 'settings'): void {
  window.dispatchEvent(new CustomEvent('babu:goto', { detail: tab }))
}

/** Opens the inpainting mask editor for an image (handled by the app shell). */
/** Opens the mask editor. The picture and its mask become the source of workspace `key` (Main by default). */
export function openMaskEditor(path: string, key = 'main'): void {
  window.dispatchEvent(new CustomEvent('babu:mask', { detail: { path, key } }))
}

/** Drag data for an image inside the app (history, library, scenes). */
export const BABU_IMAGE = 'application/x-babu-image'
export type DraggedImage = { imageId?: number; path?: string }

export function dragImage(e: React.DragEvent, img: DraggedImage): void {
  e.dataTransfer.setData(BABU_IMAGE, JSON.stringify(img))
  e.dataTransfer.effectAllowed = 'copy'
}

/** The app image being dropped, if the drop carries one. */
export function droppedImage(e: React.DragEvent): DraggedImage | null {
  const raw = e.dataTransfer.getData(BABU_IMAGE)
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as DraggedImage
    return Number.isInteger(v.imageId) || typeof v.path === 'string' ? v : null
  } catch {
    return null
  }
}

export function isImageDrag(e: React.DragEvent): boolean {
  return e.dataTransfer.types.includes(BABU_IMAGE)
}

/** Hands files to the Editor tab (the app switches to it). */
export function sendToEditor(input: { paths?: string[]; imageIds?: number[]; sceneIds?: number[] }): void {
  window.dispatchEvent(new CustomEvent('babu:editor-inbox', { detail: input }))
}

type Listener = (event: CoreEvent) => void
const listeners = new Set<Listener>()
let source: EventSource | null = null

/** One shared event stream for the whole UI. EventSource reconnects by itself. */
export function onCoreEvent(listener: Listener): () => void {
  listeners.add(listener)
  if (!source) {
    source = new EventSource(`${apiBase}/api/events?key=${encodeURIComponent(apiKey)}`)
    const handler = (e: MessageEvent<string>): void => {
      let event: CoreEvent
      try {
        event = JSON.parse(e.data) as CoreEvent
      } catch {
        return
      }
      for (const l of listeners) l(event)
    }
    for (const type of CORE_EVENT_TYPES) source.addEventListener(type, handler)
  }
  return () => {
    listeners.delete(listener)
  }
}
