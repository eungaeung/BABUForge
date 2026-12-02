import { help } from '../../help/content'
import { useEffect, useState } from 'react'
import type { UpdateState } from '@shared/api'
import type { AppSettings } from '@shared/settings'
import { hasReleaseNotes } from '@shared/release-notes'
import { api, onCoreEvent } from '../../api'
import { ReleaseNotesDialog } from '../../components/ReleaseNotes'

/** The public source repository (GPL-3.0-or-later). */
const SOURCE_URL = 'https://github.com/eungaeung/BABUForge'

/** Live update state for the settings card and the top-bar notice. */
export function useUpdateState(): UpdateState | null {
  const [state, setState] = useState<UpdateState | null>(null)
  useEffect(() => {
    void api.updateState().then(setState, () => setState(null))
    return onCoreEvent((e) => {
      if (e.type === 'update') setState(e.state)
    })
  }, [])
  return state
}

/** Settings › 업데이트. */
export function UpdateSection({ settings, onSettings }: { settings: AppSettings; onSettings: (p: Partial<AppSettings>) => void }): React.JSX.Element {
  const u = useUpdateState()
  const [notesOpen, setNotesOpen] = useState(false)
  const notes = u?.available?.notes
  const status = !u
    ? ''
    : u.ready
      ? `${u.ready} 버전을 받아 두었습니다. 다시 시작하면 설치됩니다.`
      : u.downloading !== undefined && u.available
        ? `${u.available.version} 버전을 받는 중… ${u.downloading}%`
        : u.checking
          ? '새 버전을 확인하는 중…'
          : u.error
            ? u.error
            : u.lastChecked
              ? `최신 버전입니다 (${new Date(u.lastChecked).toLocaleString()} 확인)`
              : ''
  return (
    <section className="card">
      <h2>업데이트</h2>
      <p className="muted">지금 버전 {u?.current ?? '-'}. 새 버전은 GitHub Releases에서 받습니다.</p>
      <p className="muted">
        BABUForge는 GPL-3.0-or-later 자유 소프트웨어입니다. 아무 보증 없이 제공되며, 이 라이선스에 따라 고치고 다시 배포할 수 있습니다. 소스:{' '}
        <a href={SOURCE_URL} target="_blank" rel="noreferrer">
          {SOURCE_URL.replace('https://', '')}
        </a>
      </p>
      <label {...help('set.autoUpdate')} className="check">
        <input type="checkbox" checked={settings.autoUpdate} onChange={(e) => onSettings({ autoUpdate: e.target.checked })} />
        <span>켤 때와 6시간마다 새 버전 확인 (찾으면 뒤에서 받아 두고, 끌 때 설치)</span>
      </label>
      <div className="row wrap">
        <button {...help('set.checkUpdate')} className="ghost" disabled={!u?.supported || u.checking} onClick={() => void api.checkUpdate().catch(() => undefined)}>
          지금 확인
        </button>
        {u?.ready && <button {...help('set.installUpdate')} onClick={() => void api.installUpdate()}>다시 시작해 설치</button>}
        {hasReleaseNotes(notes) && (
          <button {...help('set.releaseNotes')} className="ghost" onClick={() => setNotesOpen(true)}>
            바뀐 내용 보기
          </button>
        )}
      </div>
      {notesOpen && u?.available && hasReleaseNotes(notes) && (
        <ReleaseNotesDialog version={u.available.version} notes={notes} ready={!!u.ready} onClose={() => setNotesOpen(false)} />
      )}
      {status && <small className={u?.error ? 'error-text' : 'muted'}>{status}</small>}
    </section>
  )
}
