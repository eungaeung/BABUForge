import { help } from '../../help/content'
import { useEffect, useState } from 'react'
import { api } from '../../api'

/** Settings › 백업: export the app data, or stage a backup to restore on the next start. */
export function BackupSection(): React.JSX.Element {
  const [pending, setPending] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void api.restorePending().then((r) => setPending(r.pending), () => undefined)
  }, [])

  const pick = (): void => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.zip,application/zip'
    input.onchange = () => {
      const f = input.files?.[0]
      if (!f) return
      api.stageRestore(f).then(
        (r) => {
          setPending(true)
          setMsg(`${new Date(r.createdAt).toLocaleString()}에 만든 백업을 다시 시작할 때 복원합니다.`)
        },
        (e: unknown) => setMsg((e as Error).message)
      )
    }
    input.click()
  }

  return (
    <section className="card">
      <h2>백업</h2>
      <p className="muted">
        앱 데이터(캐릭터, 조각, 레퍼런스, 바이브, 씬 프리셋, 설정, 라이브러리 기록)를 ZIP 하나로 저장합니다. 생성한 이미지 파일은 저장 폴더에 그대로 있으므로 들어가지 않고, NAI 토큰도 넣지 않습니다.
      </p>
      <div className="row wrap">
        <button {...help('set.backup')}
          disabled={busy}
          onClick={() => {
            setBusy(true)
            api
              .exportBackup()
              .then((r) => setMsg(r.saved ? `백업을 저장했습니다 (${(r.bytes / 1024 / 1024).toFixed(1)} MB).` : '저장을 취소했습니다.'), (e: unknown) => setMsg((e as Error).message))
              .finally(() => setBusy(false))
          }}
        >
          {busy ? '만드는 중…' : '백업 만들기'}
        </button>
        <button {...help('set.restore')} className="ghost" onClick={pick}>
          백업에서 복원…
        </button>
      </div>
      {pending && (
        <div className="restore-pending">
          <span>복원이 준비되어 있습니다. 다시 시작하면 지금 데이터는 backups 폴더로 옮기고 백업으로 바꿉니다.</span>
          <div className="row">
            <button {...help('set.restoreNow')} onClick={() => void api.relaunch()}>지금 다시 시작</button>
            <button {...help('set.restoreCancel')} className="ghost" onClick={() => api.cancelRestore().then(() => (setPending(false), setMsg('복원을 취소했습니다.')))}>
              복원 취소
            </button>
          </div>
        </div>
      )}
      {msg && <small className="muted">{msg}</small>}
      <small className="muted">하루 한 번 데이터베이스를 자동으로 backups 폴더에 남깁니다 (최근 7일).</small>
      <div className="row wrap">
        <button {...help('set.diagnostics')} className="ghost small-btn" onClick={() => api.exportDiagnostics().then((r) => r.saved && setMsg('진단 정보를 저장했습니다.'), (e: unknown) => setMsg((e as Error).message))}>
          진단 정보 내보내기
        </button>
        <small className="muted">문제가 생겼을 때 최근 오류와 환경 정보를 파일로 저장합니다. 토큰·프롬프트·이미지 경로는 넣지 않습니다.</small>
      </div>
    </section>
  )
}
