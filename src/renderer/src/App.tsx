import { help } from './help/content'
import { useEffect, useState } from 'react'
import { FolderOpen, Clapperboard, House, Paintbrush, Settings as SettingsIcon, type LucideIcon } from 'lucide-react'
import { api, onCoreEvent } from './api'
import { AccountPill } from './components/AccountPill'
import { useUpdateState } from './features/settings/UpdateSection'
import { ShortcutsDialog } from './components/ShortcutsDialog'
import { HelpTip } from './components/HelpTip'
import { Onboarding } from './components/Onboarding'
import { ReleaseNotesOnce } from './components/ReleaseNotes'
import type { AppSettings } from '@shared/settings'
import type { AccountResponse, QueueJob } from '@shared/api'
import type { EditorStatus } from '@shared/editor'
import { runProgress, runStart } from '@shared/tab-progress'
import { MainPage } from './features/main/MainPage'
import { ScenePage } from './features/scene/ScenePage'
import { LibraryPage } from './features/library/LibraryPage'
import { EditorPage } from './features/editor/EditorPage'
import { MaskEditor } from './components/MaskEditor'
import { NoticeHost, showError, toast } from './components/notices'
import { SettingsContext } from './settingsContext'
import { isShortcut, setShortcutOverrides } from './shortcuts'
import { updateWorkspace } from './mainWorkspace'
import { SettingsPage } from './features/settings/SettingsPage'

/** Work going on behind each tab: images made / to make, or editor jobs left. */
function useTabProgress(): Partial<Record<Tab, string>> {
  const [queue, setQueue] = useState<{ jobs: QueueJob[]; start: number | null }>({ jobs: [], start: null })
  const [editorLeft, setEditorLeft] = useState(0)
  useEffect(() => {
    const onJobs = (jobs: QueueJob[]): void => setQueue((q) => ({ jobs, start: runStart(jobs, q.start) }))
    const onEditor = (s: EditorStatus): void => setEditorLeft(s.jobs.filter((j) => j.status === 'pending' || j.status === 'running').length)
    void api.queue().then(onJobs, () => undefined)
    void api.editorStatus().then(onEditor, () => undefined)
    return onCoreEvent((e) => {
      if (e.type === 'queue') onJobs(e.jobs)
      if (e.type === 'editor') onEditor(e.status)
    })
  }, [])
  const text = (scenes: boolean): string | undefined => {
    const p = runProgress(queue.jobs, queue.start, scenes)
    return p ? `${p.done}/${p.total}` : undefined
  }
  const main = text(false)
  const scene = text(true)
  return { ...(main ? { main } : {}), ...(scene ? { scene } : {}), ...(editorLeft ? { editor: String(editorLeft) } : {}) }
}

/**
 * 생성 알림: a short message for every finished image. While another program is in front, the
 * desktop shell shows a Windows notification instead.
 */
function useImageNotices(on: boolean): void {
  useEffect(() => {
    if (!on) return
    const seen = new Map<number, number>()
    void api.queue().then((jobs) => jobs.forEach((j) => seen.has(j.id) || seen.set(j.id, j.done)), () => undefined)
    return onCoreEvent((e) => {
      if (e.type !== 'queue') return
      for (const j of e.jobs) {
        const before = seen.get(j.id) ?? 0
        seen.set(j.id, j.done)
        if (j.done > before && document.hasFocus()) toast(`${j.label || '생성'} · ${j.done}/${j.total}장 완성`, { ms: 2500 })
      }
    })
  }, [on])
}

type Tab = 'main' | 'scene' | 'editor' | 'library' | 'settings'

const TABS: { id: Tab; label: string; icon: LucideIcon }[] = [
  { id: 'main', label: '메인', icon: House },
  { id: 'scene', label: '씬', icon: Clapperboard },
  { id: 'editor', label: '편집기', icon: Paintbrush },
  { id: 'library', label: '라이브러리', icon: FolderOpen },
  { id: 'settings', label: '설정', icon: SettingsIcon }
]

function useTheme(theme: AppSettings['theme'] | undefined, accent: AppSettings['accentTheme'] | undefined): void {
  useEffect(() => {
    const root = document.documentElement
    if (!theme || theme === 'system') root.removeAttribute('data-theme')
    else root.setAttribute('data-theme', theme)
  }, [theme])
  useEffect(() => {
    document.documentElement.setAttribute('data-accent', accent ?? 'blossom')
  }, [accent])
}

export function App(): React.JSX.Element {
  const [tab, setTab] = useState<Tab>('main')
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [account, setAccount] = useState<AccountResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [maskFor, setMaskFor] = useState<{ path: string; key: string } | null>(null)
  const updateReady = useUpdateState()?.ready
  const progress = useTabProgress()
  useImageNotices(settings?.notifyEach ?? false)
  const [shortcuts, setShortcuts] = useState(false)
  // The first-start guide. It stays open until it is finished, also after its first step has
  // registered an account. Settings can open it again.
  const [guide, setGuide] = useState(false)
  const firstStart = settings !== null && !settings.onboarded && account?.tokenStatus === 'none'
  useEffect(() => {
    if (firstStart) setGuide(true)
  }, [firstStart])
  useEffect(() => {
    const open = (): void => setGuide(true)
    window.addEventListener('babu:onboarding', open)
    return () => window.removeEventListener('babu:onboarding', open)
  }, [])

  // Before the handlers below can run with old keys.
  useEffect(() => setShortcutOverrides(settings?.shortcuts ?? {}), [settings?.shortcuts])

  // Keys for the tabs and the list of shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const typing = (e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')
      const to = TABS.find((t) => isShortcut(e, `tab.${t.id}`))
      if (to) {
        e.preventDefault()
        setTab(to.id)
      }
      if (!typing && isShortcut(e, 'help')) {
        e.preventDefault()
        setShortcuts((v) => !v)
      }
      if (e.key === 'Escape') setShortcuts(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    Promise.all([api.getSettings(), api.getAccount()])
      .then(([s, a]) => {
        setSettings(s)
        setAccount(a)
      })
      .catch((err: unknown) => setError(String(err)))
    // "편집기로 보내기" from anywhere opens the Editor tab.
    const toEditor = (): void => setTab('editor')
    window.addEventListener('babu:editor-inbox', toEditor)
    const goto = (e: Event): void => setTab((e as CustomEvent<Tab>).detail)
    window.addEventListener('babu:goto', goto)
    const mask = (e: Event): void => setMaskFor((e as CustomEvent<{ path: string; key: string }>).detail)
    window.addEventListener('babu:mask', mask)
    const off = onCoreEvent((event) => {
      if (event.type === 'settings') setSettings(event.settings)
      if (event.type === 'account') setAccount(event.account)
    })
    return () => {
      window.removeEventListener('babu:editor-inbox', toEditor)
      window.removeEventListener('babu:goto', goto)
      window.removeEventListener('babu:mask', mask)
      off()
    }
  }, [])

  useTheme(settings?.theme, settings?.accentTheme)
  // Prompt font size from Settings.
  useEffect(() => {
    if (settings) document.documentElement.style.setProperty('--prompt-font', `${settings.promptFontSize}px`)
  }, [settings?.promptFontSize])

  if (error) return <div className="fatal">코어 서버에 연결하지 못했습니다: {error}</div>
  if (!settings || !account) return <div className="loading">불러오는 중…</div>

  return (
    <SettingsContext.Provider value={settings}>
      <div className="app">
        <header className="topbar">
          <span className="brand">
            <span className="brand-a">BABU</span>
            <span className="brand-b">Forge</span>
          </span>
          <nav className="tabs" role="tablist">
            {TABS.map((t) => (
              <button {...help(`tab.${t.id}`)}
                key={t.id}
                role="tab"
                aria-selected={tab === t.id}
                className={tab === t.id ? 'tab active' : 'tab'}
                onClick={() => setTab(t.id)}
              >
                <t.icon size={15} strokeWidth={2} aria-hidden />
                {t.label}
                {/* The open tab shows its own progress. */}
                {tab !== t.id && progress[t.id] && (
                  <span className="tab-progress" title={t.id === 'editor' ? '남은 편집 작업' : '만든 장 / 전체'}>
                    {progress[t.id]}
                  </span>
                )}
              </button>
            ))}
          </nav>
          {updateReady && (
            <button className="update-pill" onClick={() => void api.installUpdate()} title="다시 시작하면 새 버전이 설치됩니다">
              새 버전 {updateReady} · 다시 시작해 설치
            </button>
          )}
          <button {...help('app.shortcuts')} className="icon help-btn" onClick={() => setShortcuts(true)} title="단축키 목록" aria-label="단축키 목록">
            ?
          </button>
          <AccountPill account={account} />
        </header>
        <NoticeHost />
        {settings.helpTips && <HelpTip />}
        {shortcuts && <ShortcutsDialog onClose={() => setShortcuts(false)} />}
        {guide && <Onboarding settings={settings} account={account} onDone={() => setGuide(false)} />}
        <ReleaseNotesOnce />
        {/* Pages stay mounted so switching tabs keeps their state. */}
        <main className="page-host">
          <section hidden={tab !== 'main'} className="page">
            <MainPage account={account} settings={settings} active={tab === 'main'} />
          </section>
          <section hidden={tab !== 'scene'} className="page">
            <ScenePage account={account} settings={settings} active={tab === 'scene'} />
          </section>
          <section hidden={tab !== 'editor'} className="page">
            <EditorPage active={tab === 'editor'} />
          </section>
          <section hidden={tab !== 'library'} className="page">
            <LibraryPage active={tab === 'library'} />
          </section>
          <section hidden={tab !== 'settings'} className="page">
            <SettingsPage settings={settings} account={account} />
          </section>
        </main>
        {maskFor && (
          <MaskEditor
            path={maskFor.path}
            onClose={() => setMaskFor(null)}
            onSave={(blob, region) => {
              const { path: source, key } = maskFor
              setMaskFor(null)
              api
                .saveMask(blob)
                .then(({ path }) =>
                  updateWorkspace(key, (w) => ({
                    ...w,
                    source: { path: source, strength: w.source?.strength ?? 1, noise: 0, maskPath: path, ...(region ? { region } : {}) }
                  }))
                )
                .then(
                  () => setTab(key === 'main' ? 'main' : 'scene'),
                  (e: unknown) => showError((e as Error).message)
                )
            }}
          />
        )}
      </div>
    </SettingsContext.Provider>
  )
}
