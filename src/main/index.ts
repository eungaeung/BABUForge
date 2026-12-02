import { app, BrowserWindow, clipboard, ClipboardItem, dialog, safeStorage, shell } from 'electron'
import { basename, join } from 'node:path'
import { copyFileSync, writeFileSync } from 'node:fs'
import { createCore, type Core, type Desktop } from '@core/core'
import { applyPendingRestore } from '@core/backup'
import { automated, automatedDataDir, uiTest } from './automated'
import { setupUpdater } from './updater'
import { attachShell, loadWindowState } from './shell'
import { startServer, type RunningServer } from '@core/server'
import type { Cipher } from '@core/secrets'

const safeStorageCipher: Cipher = {
  available: () => safeStorage.isEncryptionAvailable(),
  encrypt: (plain) => safeStorage.encryptString(plain),
  decrypt: (data) => safeStorage.decryptString(data)
}

const desktop: Desktop = {
  copyImage: (png) => clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })]),
  saveImageAs: async (path) => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const opts = { defaultPath: basename(path), filters: [{ name: 'PNG', extensions: ['png'] }] }
    const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (res.canceled || !res.filePath) return false
    copyFileSync(path, res.filePath)
    return true
  },
  reveal: (path) => shell.showItemInFolder(path),
  openFolder: async (path) => {
    const err = await shell.openPath(path)
    if (err) throw new Error(err)
  },
  trash: (path) => shell.trashItem(path),
  pickFolder: async () => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const opts = { properties: ['openDirectory' as const] }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return res.canceled ? null : (res.filePaths[0] ?? null)
  },
  relaunch: () => {
    app.relaunch()
    app.exit(0)
  },
  saveBytes: async (defaultName, data, filter) => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const opts = { defaultPath: defaultName, filters: [filter] }
    const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (res.canceled || !res.filePath) return false
    writeFileSync(res.filePath, data)
    return true
  }
}

let core: Core | null = null
let server: RunningServer | null = null

function createWindow(srv: RunningServer, c: Core, dataDir: string): BrowserWindow {
  const state = loadWindowState(dataDir)
  const win = new BrowserWindow({
    width: state.width,
    height: state.height,
    ...(state.x !== undefined && state.y !== undefined ? { x: state.x, y: state.y } : {}),
    minWidth: 1100,
    minHeight: 700,
    show: false,
    title: 'BABUForge',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // Automated runs may sit behind other windows; keep timers and painting running there.
      backgroundThrottling: !automated,
      additionalArguments: [`--babu-api=${srv.baseUrl}`, `--babu-key=${srv.key}`]
    }
  })
  // UI tests must not take the keyboard away from whoever is working on this PC.
  win.once('ready-to-show', () => (uiTest ? win.showInactive() : win.show()))
  attachShell(win, c, dataDir, state)
  // Links open in the system browser, never inside the app window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  // Smoke mode: load the UI, print its text, save a screenshot, then quit. Used for checks without a person.
  const smokeShot = process.env['BABU_SMOKE']
  if (smokeShot) {
    // Renderer errors and crashes show up in the smoke output.
    win.webContents.on('console-message', (e) => {
      if (e.level === 'error' || e.level === 'warning') console.log(`[smoke] console ${e.level}: ${e.message}`)
    })
    win.webContents.on('render-process-gone', (_e, d) => console.log(`[smoke] renderer gone: ${d.reason}`))
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        // Optional script to put the UI in a state worth capturing (open a panel, etc.).
        const script = process.env['BABU_SMOKE_JS']
        if (script) {
          await win.webContents.executeJavaScript(script).catch((e: unknown) => console.log(`[smoke] script error ${String(e)}`))
          await new Promise((r) => setTimeout(r, 800))
        }
        // Optional real input (trusted events): [{type:'mouseDown',x,y,button,clickCount}, {wait:ms}, {js:'expr'}].
        const steps = process.env['BABU_SMOKE_INPUT']
        if (steps) {
          for (const step of JSON.parse(steps) as Record<string, unknown>[]) {
            if (typeof step['wait'] === 'number') await new Promise((r) => setTimeout(r, step['wait'] as number))
            else if (typeof step['js'] === 'string') {
              const out: unknown = await win.webContents.executeJavaScript(step['js']).catch((e: unknown) => `error ${String(e)}`)
              console.log(`[smoke] js ${JSON.stringify(out)}`)
            } else win.webContents.sendInputEvent(step as unknown as Electron.MouseInputEvent)
          }
          await new Promise((r) => setTimeout(r, 500))
        }
        const text = (await win.webContents.executeJavaScript('document.body.innerText')) as string
        console.log(`[smoke] ${text.replace(/\s+/g, ' ').slice(0, 300)}`)
        const image = await win.webContents.capturePage()
        writeFileSync(smokeShot, image.toPNG())
        app.quit()
      }, 1500)
    })
  }

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) void win.loadURL(devUrl)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
  return win
}

if (automatedDataDir) app.setPath('userData', join(automatedDataDir, 'electron'))

if (!automatedDataDir && !app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })

  void app.whenReady().then(async () => {
    // Dev runs keep their data inside the project so they never touch an installed copy.
    const dataDir = automatedDataDir ?? (app.isPackaged ? app.getPath('userData') : join(app.getAppPath(), '.devdata'))
    // A restore chosen in Settings is applied before the database opens.
    await applyPendingRestore(dataDir, join(dataDir, 'babuforge.db')).catch((e: unknown) => console.error('restore failed', e))
    core = createCore({
      version: app.getVersion(),
      dataDir,
      cipher: safeStorageCipher,
      // Automated runs keep images inside their own data folder, never in the real Pictures folder.
      picturesDir: automatedDataDir ? join(automatedDataDir, 'pictures') : app.getPath('pictures'),
      // Packaged builds copy resources/ next to the app (extraResources); dev runs read the project folder.
      resourcesDir: app.isPackaged ? join(process.resourcesPath, 'resources') : join(app.getAppPath(), 'resources'),
      desktop
    })
    desktop.updates = setupUpdater(core)
    if (core.account().tokenStatus === 'ok') void core.refreshSubscription()
    server = await startServer(core)
    createWindow(server, core, dataDir)
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0 && server && core) createWindow(server, core, dataDir)
    })
  })

  app.on('window-all-closed', () => {
    app.quit()
  })

  app.on('will-quit', () => {
    void server?.close()
    core?.close()
  })
}
