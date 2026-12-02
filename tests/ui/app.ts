import { createRequire } from 'node:module'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron, type ElectronApplication, type Page } from 'playwright-core'

export interface OutsideCall {
  kind: 'generate' | 'blocked' | 'trash'
  address?: string
  path?: string
  seed?: number
  width?: number
  height?: number
  input?: string
}

/** The built app in its own temporary data folder, cut off from the outside (see fake-outside.cjs). */
export interface TestApp {
  page: Page
  dir: string
  /** Console errors and warnings, page errors and crashes so far. */
  problems: string[]
  /** What the app asked of the outside so far. */
  calls(kind: OutsideCall['kind']): OutsideCall[]
  /** The app's own API, the way the window uses it. */
  api<T = unknown>(method: string, path: string, body?: unknown): Promise<T>
  close(): Promise<void>
}

export async function startApp(): Promise<TestApp> {
  const root = process.cwd()
  const dir = mkdtempSync(join(tmpdir(), 'babu-ui-'))
  const logFile = join(dir, 'outside.log')
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(process.env)) if (value !== undefined) env[name] = value
  // Left over from a dev run or a smoke run in the same terminal.
  for (const name of ['ELECTRON_RENDERER_URL', 'ELECTRON_RUN_AS_NODE', 'BABU_SMOKE', 'BABU_SMOKE_JS', 'BABU_SMOKE_INPUT']) delete env[name]

  const app: ElectronApplication = await _electron.launch({
    executablePath: createRequire(import.meta.url)('electron') as unknown as string,
    args: ['-r', join(root, 'tests', 'ui', 'fake-outside.cjs'), root],
    cwd: root,
    env: { ...env, BABU_UI_TEST: '1', BABU_DATA_DIR: dir, BABU_UI_LOG: logFile }
  })
  const problems: string[] = []
  const page = await app.firstWindow()
  page.on('console', (m) => {
    // Failed requests are listed below, with their address.
    if ((m.type() === 'error' || m.type() === 'warning') && !m.text().startsWith('Failed to load resource')) problems.push(`${m.type()}: ${m.text()}`)
  })
  page.on('response', (r) => {
    if (r.status() >= 400) problems.push(`${r.status()} ${r.request().method()} ${decodeURIComponent(r.url())}`)
  })
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
  page.on('crash', () => problems.push('the window crashed'))
  page.setDefaultTimeout(10_000)
  await page.getByRole('tab', { name: '메인' }).waitFor()

  return {
    page,
    dir,
    problems,
    calls: (kind) =>
      existsSync(logFile)
        ? readFileSync(logFile, 'utf8')
            .split('\n')
            .filter(Boolean)
            .map((l) => JSON.parse(l) as OutsideCall)
            .filter((c) => c.kind === kind)
        : [],
    api: (method, path, body) =>
      page.evaluate(`(async () => {
        const res = await fetch(babu.apiBase + ${JSON.stringify(path)}, {
          method: ${JSON.stringify(method)},
          headers: { 'x-babu-key': babu.apiKey, 'content-type': 'application/json' },
          ${body === undefined ? '' : `body: ${JSON.stringify(JSON.stringify(body))}`}
        })
        if (!res.ok) throw new Error(${JSON.stringify(`${method} ${path}: `)} + res.status + ' ' + (await res.text()))
        return res.json()
      })()`),
    close: async () => {
      await app.close()
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
    }
  }
}
