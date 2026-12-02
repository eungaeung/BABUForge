import { app } from 'electron'
import { autoUpdater } from 'electron-updater'
import type { Core } from '@core/core'
import type { UpdateState } from '@shared/api'
import { joinReleaseNotes } from '@shared/release-notes'

const SIX_HOURS = 6 * 60 * 60 * 1000

/**
 * Checks GitHub Releases for a newer installer (see `publish` in electron-builder.yml),
 * downloads it in the background and installs it when the app quits or when the user asks.
 * Only packaged builds update themselves.
 */
export function setupUpdater(core: Core): NonNullable<Core['desktop']>['updates'] {
  let state: UpdateState = {
    supported: app.isPackaged,
    current: app.getVersion(),
    ...(app.isPackaged ? {} : { error: '개발 실행에서는 업데이트를 확인하지 않습니다' })
  }
  const set = (patch: Partial<UpdateState>): void => {
    state = { ...state, ...patch }
    core.events.emit({ type: 'update', state })
  }

  if (app.isPackaged) {
    autoUpdater.autoDownload = true
    autoUpdater.autoInstallOnAppQuit = true
    // Notes of every version since this one, not only the newest.
    autoUpdater.fullChangelog = true
    autoUpdater.on('checking-for-update', () => set({ checking: true, error: undefined }))
    autoUpdater.on('update-not-available', () => set({ checking: false, lastChecked: Date.now(), available: undefined }))
    autoUpdater.on('update-available', (info) => {
      const notes = joinReleaseNotes(info.releaseNotes)
      set({ checking: false, lastChecked: Date.now(), available: { version: info.version, ...(notes ? { notes } : {}) }, downloading: 0 })
    })
    autoUpdater.on('download-progress', (p) => set({ downloading: Math.round(p.percent) }))
    autoUpdater.on('update-downloaded', (info) => set({ downloading: undefined, ready: info.version }))
    autoUpdater.on('error', (err) => set({ checking: false, downloading: undefined, error: `업데이트 확인 실패: ${err.message}` }))
  }

  const check = async (): Promise<void> => {
    if (!app.isPackaged) return
    try {
      await autoUpdater.checkForUpdates()
    } catch (err) {
      set({ checking: false, error: `업데이트 확인 실패: ${(err as Error).message}` })
    }
  }

  if (app.isPackaged && !process.env['BABU_SMOKE']) {
    const auto = (): void => {
      if (core.settings.get().autoUpdate) void check()
    }
    setTimeout(auto, 10_000)
    setInterval(auto, SIX_HOURS)
  }

  return {
    state: () => state,
    check,
    install: () => {
      if (state.ready) autoUpdater.quitAndInstall(false, true)
    }
  }
}
