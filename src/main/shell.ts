import { BrowserWindow, dialog, Notification, powerSaveBlocker, screen } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Core } from '@core/core'
import type { QueueJob } from '@shared/api'
import { automated } from './automated'

interface WindowState {
  x?: number
  y?: number
  width: number
  height: number
  maximized: boolean
}

const DEFAULT_STATE: WindowState = { width: 1600, height: 940, maximized: false }

/** Size and place of the window when it was last closed, if it still fits on a screen. */
export function loadWindowState(dataDir: string): WindowState {
  try {
    const s = JSON.parse(readFileSync(join(dataDir, 'window-state.json'), 'utf8')) as WindowState
    const width = Math.max(1100, Math.round(s.width))
    const height = Math.max(700, Math.round(s.height))
    if (typeof s.x === 'number' && typeof s.y === 'number') {
      // Forget the position when that monitor is gone.
      const visible = screen.getAllDisplays().some((d) => {
        const a = d.workArea
        return s.x! + 100 < a.x + a.width && s.x! + width - 100 > a.x && s.y! >= a.y - 10 && s.y! < a.y + a.height - 50
      })
      if (visible) return { x: s.x, y: s.y, width, height, maximized: !!s.maximized }
    }
    return { width, height, maximized: !!s.maximized }
  } catch {
    return DEFAULT_STATE
  }
}

function saveWindowState(dataDir: string, win: BrowserWindow): void {
  const b = win.getNormalBounds()
  const state: WindowState = { x: b.x, y: b.y, width: b.width, height: b.height, maximized: win.isMaximized() }
  try {
    writeFileSync(join(dataDir, 'window-state.json'), JSON.stringify(state))
  } catch {
    // Not worth failing a close over.
  }
}

/**
 * Desktop behaviour around the main window: remembers its size, asks before closing while work
 * is running, follows the UI size setting, keeps the PC awake during generation, and shows
 * Windows notifications when a batch ends.
 */
export function attachShell(win: BrowserWindow, core: Core, dataDir: string, state: WindowState): void {
  if (state.maximized) win.once('ready-to-show', () => win.maximize())

  // ---- busy state ----
  let jobs: QueueJob[] = core.queue.list()
  let editorBusy = false
  const busy = (): boolean => editorBusy || jobs.some((j) => j.status === 'running' || j.status === 'pending')

  // ---- close: remember the window, confirm while busy ----
  let confirmed = false
  win.on('close', (e) => {
    saveWindowState(dataDir, win)
    if (confirmed || automated || !busy()) return
    const answer = dialog.showMessageBoxSync(win, {
      type: 'warning',
      buttons: ['닫기', '취소'],
      defaultId: 1,
      cancelId: 1,
      title: 'BABUForge',
      message: '생성이나 편집 작업이 아직 진행 중입니다.',
      detail: '지금 닫으면 남은 작업은 취소됩니다. 닫을까요?'
    })
    if (answer === 1) e.preventDefault()
    else confirmed = true
  })

  // ---- UI size ----
  const applyZoom = (): void => {
    if (!win.isDestroyed()) win.webContents.setZoomFactor(core.settings.get().uiScale / 100)
  }
  win.webContents.on('did-finish-load', applyZoom)

  // ---- keep awake while working ----
  let blocker: number | null = null
  const updateBlocker = (): void => {
    const want = busy()
    if (want && blocker === null) blocker = powerSaveBlocker.start('prevent-app-suspension')
    if (!want && blocker !== null) {
      powerSaveBlocker.stop(blocker)
      blocker = null
    }
  }

  // ---- notifications ----
  const notify = (title: string, body: string): void => {
    const s = core.settings.get()
    if (automated || !Notification.isSupported()) return
    // Only when the user is looking elsewhere.
    if (win.isFocused() && !win.isMinimized()) return
    const n = new Notification({ title, body, silent: !s.notifySound })
    n.on('click', () => {
      if (win.isMinimized()) win.restore()
      win.focus()
    })
    n.show()
  }

  const off = core.events.subscribe((e) => {
    if (e.type === 'settings') applyZoom()
    if (e.type === 'editor') {
      editorBusy = e.status.jobs.some((j) => j.status === 'running' || j.status === 'pending')
      updateBlocker()
    }
    if (e.type !== 'queue') return
    const before = new Map(jobs.map((j) => [j.id, j.status]))
    const made = new Map(jobs.map((j) => [j.id, j.done]))
    jobs = e.jobs
    updateBlocker()
    const s = core.settings.get()
    for (const j of jobs) {
      // The last image of a batch is announced with the batch, when that is on.
      const last = j.done >= j.total && s.notifyDone
      if (s.notifyEach && !last && j.done > (made.get(j.id) ?? 0)) notify('이미지 완성', `${j.label || '생성'} ${j.done}/${j.total}장`)
      const was = before.get(j.id)
      if (was === j.status || (was !== 'running' && was !== 'pending')) continue
      if (j.status === 'done' && s.notifyDone) notify('생성 완료', `${j.label || '생성'} ${j.done}장을 만들었습니다.`)
      if (j.status === 'failed' && s.notifyFail) notify('생성이 멈췄습니다', `${j.label || '생성'}: ${j.error ?? '알 수 없는 오류'}`)
    }
  })
  win.on('closed', () => {
    off()
    if (blocker !== null) powerSaveBlocker.stop(blocker)
  })
}

