import { usageDepleted } from '@shared/nai/cost'
import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
import { openDb, type Db } from './db'
import { SettingsRepo } from './settings-repo'
import { TokenStore, type Cipher } from './secrets'
import { EventBus } from './events'
import { ImagesRepo } from './images-repo'
import { GenerationQueue, type QueueDeps } from './queue'
import { fetchSubscription } from './nai/client'
import { TreeRepo } from './tree-repo'
import { CharactersRepo, FragmentsRepo } from './library-repos'
import { WorkspaceRepo } from './workspace'
import { ScenesRepo } from './scenes'
import { Editor } from './editor'
import { RefsRepo } from './refs'
import { VibesRepo } from './vibes'
import { Accounts } from './accounts'
import { AccountRotation } from './account-rotation'
import { dailySnapshot } from './backup'
import { ErrorLog } from './diagnostics'
import { encodeVibe } from './nai/client'
import { readFileSync } from 'node:fs'
import { TokenCounter } from './token-counter'
import { TagIndex } from './tags'
import { UndoTrash } from './undo-trash'
import { renameSync } from 'node:fs'
import { basename } from 'node:path'
import { safeDirName } from '@shared/scenes'
import type { TreeKind } from '@shared/tree'
import type { UpdateState, AccountSummary, AccountResponse, ImageSource } from '@shared/api'
import type { Subscription } from '@shared/nai/cost'

/**
 * Everything the server needs, wired once at startup. Nothing here imports Electron,
 * so the same core can later run headless (LAN access, MCP).
 */
export interface Core {
  version: string
  dataDir: string
  db: Db
  settings: SettingsRepo
  /** Recent errors, for "진단 정보 내보내기". */
  errors: ErrorLog
  /** NovelAI accounts; read / write / clear act on the one in use. */
  tokens: Accounts
  events: EventBus
  images: ImagesRepo
  queue: GenerationQueue
  trees: Record<TreeKind, TreeRepo>
  characters: CharactersRepo
  fragments: FragmentsRepo
  workspaces: WorkspaceRepo
  scenes: ScenesRepo
  refs: RefsRepo
  vibes: VibesRepo
  editor: Editor
  /** Offline prompt token counts (bundled tokenizers). */
  tokenCounter: TokenCounter
  /** Danbooru tag autocomplete (bundled list). */
  tags: TagIndex
  /** Deletes that can be undone for a short while before they reach the recycle bin. */
  undo: UndoTrash
  desktop?: Desktop
  /**
   * Wraps a change to a folder tree. For the scene tree it moves the image folders on disk to
   * match afterwards; failures arrive as a notice event and the error is returned.
   */
  changeTree<T>(kind: TreeKind, fn: () => T): T
  /** Broadcasts that a tree changed (no disk work). */
  treeChanged(kind: TreeKind): void
  account(): AccountResponse
  /** The NovelAI token, or throws with a message for the user. */
  naiToken(): string
  /**
   * Runs one NovelAI request at a time (generation, vibe encoding, director tools), so a tool
   * started during a batch waits for the current image instead of hitting the concurrency limit.
   */
  exclusive<T>(fn: () => Promise<T>): Promise<T>
  /** Reads the subscription now and broadcasts the account state. */
  refreshSubscription(): Promise<Subscription | null>
  /** Subscription for cost checks (tests replace it). */
  subscription(): Promise<Subscription | null>
  saveDir(source: ImageSource, sceneId?: number): string
  /** Where images added from outside are copied. */
  externalDir(): string
  /** The built-in Main folder (used when no other folder is chosen as the save target). */
  defaultMainDir(): string
  sceneRoot(): string
  /** The scene folder used when the setting is empty. */
  defaultSceneRoot(): string
  close(): void
}

/** OS features the desktop shell provides. Missing when the core runs headless. */
export interface Desktop {
  /** Puts a picture on the clipboard. The system clipboard takes PNG only. */
  copyImage(png: Uint8Array): Promise<void>
  saveImageAs(path: string): Promise<boolean>
  reveal(path: string): void
  openFolder(path: string): Promise<void>
  /** Moves a file to the recycle bin. */
  trash(path: string): Promise<void>
  /** Folder picker. Null when cancelled. */
  pickFolder(): Promise<string | null>
  /** Restarts the app (after a restore is staged). */
  relaunch(): void
  /** App updates; missing when the shell cannot update itself. */
  updates?: {
    state(): UpdateState
    check(): Promise<void>
    install(): void
  }
  /** Asks where to save, then writes the bytes. False when the user cancels. */
  saveBytes(defaultName: string, data: Uint8Array, filter: { name: string; extensions: string[] }): Promise<boolean>
}

export interface CoreOptions {
  desktop?: Desktop
  version: string
  dataDir: string
  cipher: Cipher
  /** Default parent for saved images (the user's Pictures folder). */
  picturesDir: string
  /** Bundled data (tokenizers, tag list). Defaults to `<cwd>/resources`. */
  resourcesDir?: string
  /** Pass ':memory:' in tests. Defaults to `<dataDir>/babuforge.db`. */
  dbFile?: string
  /** Test hooks. */
  queue?: Partial<Pick<QueueDeps, 'sleep' | 'generate' | 'subscription' | 'switchAccount'>> & {
    encodeVibe?: (imageBase64: string, infoExtracted: number, model: string) => Promise<string>
  }
}

export function createCore(opts: CoreOptions): Core {
  mkdirSync(opts.dataDir, { recursive: true })
  const db = openDb(opts.dbFile ?? join(opts.dataDir, 'babuforge.db'))
  // One database copy per day, the last seven kept.
  if (opts.dbFile !== ':memory:') {
    try {
      dailySnapshot(db, opts.dataDir)
    } catch {
      // A failed snapshot must not stop the app.
    }
  }
  const settings = new SettingsRepo(db)
  const tokens = new Accounts(opts.dataDir, opts.cipher, settings)
  const events = new EventBus()
  const images = new ImagesRepo(db)
  const trees: Record<TreeKind, TreeRepo> = {
    character: new TreeRepo(db, 'character'),
    fragment: new TreeRepo(db, 'fragment'),
    reference: new TreeRepo(db, 'reference'),
    vibe: new TreeRepo(db, 'vibe'),
    scene_preset: new TreeRepo(db, 'scene_preset')
  }

  /** Last subscription read per account. */
  const subs = new Map<string, Subscription>()
  let subscriptionError: string | undefined

  const summaries = (): AccountSummary[] =>
    tokens.list().map((a) => {
      const st = tokens.store(a.id).read()
      const sub = subs.get(a.id)
      return {
        id: a.id,
        label: a.label,
        active: a.id === tokens.activeId(),
        tokenStatus: st.status,
        ...(st.status === 'ok' ? { tokenHint: st.token.slice(-4) } : {}),
        ...(sub ? { subscription: sub } : {})
      }
    })

  const account = (): AccountResponse => {
    const state = tokens.read()
    const accounts = summaries()
    if (state.status !== 'ok') return { tokenStatus: state.status, accounts }
    const subscription = subs.get(tokens.activeId())
    return {
      tokenStatus: 'ok',
      tokenHint: state.token.slice(-4),
      ...(subscription ? { subscription } : {}),
      ...(subscriptionError ? { subscriptionError } : {}),
      accounts
    }
  }

  const token = (): string => {
    const state = tokens.read()
    if (state.status === 'ok') return state.token
    throw new Error(
      state.status === 'none' ? 'NAI 토큰을 먼저 등록하세요 (설정 › NAI 계정).' : '저장된 NAI 토큰을 읽지 못했습니다.'
    )
  }

  const refreshSubscription = async (): Promise<Subscription | null> => {
    const id = tokens.activeId()
    try {
      subs.set(id, await fetchSubscription(token()))
      subscriptionError = undefined
    } catch (err) {
      subs.delete(id)
      subscriptionError = (err as Error).message
    }
    events.emit({ type: 'account', account: account() })
    return subs.get(id) ?? null
  }

  /**
   * The V5 gauge of the account in use ran out: moves to the next Opus account whose gauge
   * still has some left. Returns false when there is none (or switching is off).
   */
  const switchForFree = async (): Promise<boolean> => {
    if (!settings.get().autoSwitch) return false
    const current = tokens.activeId()
    for (const a of tokens.list()) {
      if (a.id === current) continue
      const st = tokens.store(a.id).read()
      if (st.status !== 'ok') continue
      try {
        const sub = await fetchSubscription(st.token)
        subs.set(a.id, sub)
        if (sub.tier === 'opus' && !sub.expired && sub.usage && !usageDepleted(sub.usage)) {
          tokens.activate(a.id)
          events.emit({ type: 'notice', level: 'info', message: `V5 게이지가 바닥나서 "${a.label}" 계정으로 바꿨습니다` })
          events.emit({ type: 'account', account: account() })
          return true
        }
      } catch {
        // This account cannot be read now; try the next one.
      }
    }
    return false
  }

  // 교대 생성: each image is made on the next account with a token.
  const turns = new AccountRotation()
  const readyAccounts = (): string[] => tokens.list().filter((a) => tokens.store(a.id).read().status === 'ok').map((a) => a.id)
  const rotation = {
    on: () => settings.get().rotateOn && readyAccounts().length > 1,
    active: () => tokens.activeId(),
    candidates: () => turns.candidates(readyAccounts(), tokens.activeId()),
    activate: (id: string) => {
      tokens.activate(id)
      events.emit({ type: 'account', account: account() })
    },
    used: () => turns.used(tokens.activeId())
  }

  const workspaces = new WorkspaceRepo(db)
  const sceneRoot = (): string => settings.get().sceneSaveDir || join(opts.picturesDir, 'BABUForge', 'scenes')
  const scenes = new ScenesRepo(db, trees.scene_preset, images, workspaces, sceneRoot)

  const saveDir = (source: ImageSource, sceneId?: number): string => {
    if (sceneId !== undefined) return scenes.dirOf(sceneId)
    if (source === 'scene') return sceneRoot()
    return settings.get().basicSaveDir || join(opts.picturesDir, 'BABUForge', 'basic')
  }

  const treeChanged = (kind: TreeKind): void => {
    if (kind === 'scene_preset') events.emit({ type: 'scenes' })
    events.emit({ type: 'tree', kind })
  }

  const changeTree = <T>(kind: TreeKind, fn: () => T): T => {
    if (kind !== 'scene_preset') {
      const result = fn()
      treeChanged(kind)
      return result
    }
    const { result, error } = scenes.withPaths(fn)
    if (error) events.emit({ type: 'notice', level: 'error', message: error })
    treeChanged(kind)
    return result
  }

  let naiChain: Promise<unknown> = Promise.resolve()
  const exclusive = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = naiChain.then(fn, fn)
    naiChain = run.catch(() => undefined)
    return run
  }
  const vibes = new VibesRepo(db, trees.vibe, join(opts.dataDir, 'vibes'))
  const queue = new GenerationQueue({
    images,
    settings,
    events,
    token,
    subscription: opts.queue?.subscription ?? refreshSubscription,
    saveDir,
    sceneFileStem: (id) => safeDirName(scenes.scene(id)?.name ?? 'scene'),
    vibes: {
      cached: (v, model) => vibes.encoding(v.id, model, v.infoExtracted),
      encode: async (v, model) => {
        const encode = opts.queue?.encodeVibe ?? ((img: string, ie: number, m: string) => encodeVibe(token(), img, ie, m))
        const encoding = await exclusive(() => encode(readFileSync(v.imagePath).toString('base64'), v.infoExtracted, model.replace(/-inpainting$/, '')))
        vibes.saveEncoding(v.id, model, v.infoExtracted, encoding)
        events.emit({ type: 'tree', kind: 'vibe' })
        return encoding
      }
    },
    ...(opts.queue?.sleep ? { sleep: opts.queue.sleep } : {}),
    ...(opts.queue?.generate ? { generate: opts.queue.generate } : {}),
    exclusive,
    switchAccount: opts.queue?.switchAccount ?? switchForFree,
    rotation
  })

  const core: Core = {
    version: opts.version,
    dataDir: opts.dataDir,
    db,
    settings,
    tokens,
    events,
    images,
    queue,
    trees,
    characters: new CharactersRepo(db, trees.character, join(opts.dataDir, 'characters')),
    fragments: new FragmentsRepo(db, trees.fragment),
    workspaces,
    scenes,
    refs: new RefsRepo(db, trees.reference, join(opts.dataDir, 'refs')),
    vibes,
    tokenCounter: new TokenCounter(opts.resourcesDir ?? join(process.cwd(), 'resources')),
    tags: TagIndex.fromResources(opts.resourcesDir ?? join(process.cwd(), 'resources')),
    treeChanged,
    changeTree,
    sceneRoot,
    ...(opts.desktop ? { desktop: opts.desktop } : {}),
    account,
    naiToken: token,
    errors: new ErrorLog({ events }),
    subscription: opts.queue?.subscription ?? refreshSubscription,
    exclusive,
    refreshSubscription,
    saveDir,
    externalDir: () => join(opts.picturesDir, 'BABUForge', 'external'),
    defaultMainDir: () => join(opts.picturesDir, 'BABUForge', 'basic'),
    defaultSceneRoot: () => join(opts.picturesDir, 'BABUForge', 'scenes'),
    editor: undefined as unknown as Editor,
    undo: undefined as unknown as UndoTrash,
    close(): void {
      core.undo.close()
      queue.cancel()
      core.editor.cancel()
      db.close()
    }
  }
  core.editor = new Editor(core, join(opts.dataDir, 'upscaler'), join(opts.dataDir, 'rembg'))
  core.undo = new UndoTrash({
    dir: join(opts.dataDir, 'undo-trash'),
    images,
    // Recycle bin on the desktop; headless, a trash folder in the app data. Never a hard delete.
    trash: async (path) => {
      if (opts.desktop) return opts.desktop.trash(path)
      const dir = join(opts.dataDir, 'trash')
      mkdirSync(dir, { recursive: true })
      renameSync(path, join(dir, `${Date.now()}_${basename(path)}`))
    },
    onChange: () => events.emit({ type: 'imagesChanged' })
  })
  void core.undo.sweep().catch(() => undefined)
  return core
}
