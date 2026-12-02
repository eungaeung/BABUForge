import os from 'node:os'
import type { Core } from './core'
import { SCHEMA_VERSION } from './db'

interface LoggedError {
  at: string
  where: string
  message: string
}

/**
 * Keeps the last errors the app showed (notices, failed generation and editor jobs) so they can
 * be saved for troubleshooting. Nothing here is sent anywhere.
 */
export class ErrorLog {
  private readonly items: LoggedError[] = []
  private readonly seenJobs = new Set<string>()

  constructor(core: Pick<Core, 'events'>) {
    core.events.subscribe((e) => {
      if (e.type === 'notice' && e.level === 'error') this.add('notice', e.message)
      if (e.type === 'queue') for (const j of e.jobs) if (j.status === 'failed' && j.error) this.once(`q${j.id}`, 'generation', j.error)
      if (e.type === 'editor') for (const j of e.status.jobs) if (j.status === 'failed' && j.error) this.once(`e${j.id}`, `editor:${j.tool}`, j.error)
    })
  }

  private once(key: string, where: string, message: string): void {
    if (this.seenJobs.has(key)) return
    this.seenJobs.add(key)
    this.add(where, message)
  }

  add(where: string, message: string): void {
    this.items.push({ at: new Date().toISOString(), where, message: message.slice(0, 500) })
    if (this.items.length > 200) this.items.shift()
  }

  list(): LoggedError[] {
    return [...this.items]
  }
}

/**
 * Environment and state for a bug report. Leaves out the NAI token, the MCP key, account names,
 * prompts and image paths.
 */
export function diagnostics(core: Core, errors: ErrorLog): Record<string, unknown> {
  const s = core.settings.get()
  const count = (sql: string): number => (core.db.prepare(sql).get() as { n: number }).n
  const { accounts, activeAccount: _a, basicSaveDir, sceneSaveDir, mainFolders, ...settings } = s
  return {
    createdAt: new Date().toISOString(),
    app: { version: core.version, schema: SCHEMA_VERSION },
    runtime: { node: process.versions.node, electron: process.versions['electron'] ?? null, chrome: process.versions['chrome'] ?? null },
    os: { platform: process.platform, release: os.release(), arch: process.arch, cpus: os.cpus().length, memoryGb: Math.round(os.totalmem() / 1024 ** 3) },
    settings: { ...settings, accounts: accounts.length, customSaveFolders: { basic: !!basicSaveDir, scene: !!sceneSaveDir, extraMain: mainFolders.length } },
    account: { tokenStatus: core.account().tokenStatus, tier: core.account().subscription?.tier ?? null },
    counts: {
      images: count('SELECT COUNT(*) AS n FROM images'),
      characters: count('SELECT COUNT(*) AS n FROM characters'),
      fragments: count('SELECT COUNT(*) AS n FROM fragments'),
      references: count('SELECT COUNT(*) AS n FROM refs'),
      vibes: count('SELECT COUNT(*) AS n FROM vibes'),
      scenePresets: count('SELECT COUNT(*) AS n FROM scene_presets'),
      scenes: count('SELECT COUNT(*) AS n FROM scenes')
    },
    queue: core.queue.list().map((j) => ({ status: j.status, done: j.done, total: j.total, error: j.error })),
    editor: { engineInstalled: core.editor.status().engine.installed, gpus: core.editor.status().gpus?.length ?? null },
    recentErrors: errors.list()
  }
}
