import { useEffect, useState } from 'react'
import { api } from '../../api'
import { showError, toast } from '../../components/notices'

type Preview = Awaited<ReturnType<typeof api.sceneRootPreview>>

/**
 * "씬 저장 폴더". Each scene remembers its folder, so changing the setting asks whether the
 * existing scenes move along or stay where they are. The path changes only on "찾기", "적용" or
 * "기본값", never while typing.
 */
export function SceneFolderField(props: { value: string }): React.JSX.Element {
  const [draft, setDraft] = useState(props.value)
  const [ask, setAsk] = useState<{ path: string; preview: Preview } | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => setDraft(props.value), [props.value])

  const apply = (path: string, move: boolean): void => {
    setBusy(true)
    api
      .applySceneRoot(path, move)
      .then((r) => {
        setAsk(null)
        if (r.failed) showError(r.message)
        else toast(r.message, { ms: 8000 })
      })
      .catch((err: unknown) => showError(String(err instanceof Error ? err.message : err)))
      .finally(() => setBusy(false))
  }

  const begin = (path: string): void => {
    setBusy(true)
    api
      .sceneRootPreview(path)
      .then((preview) => {
        // Nothing to move and nothing waiting there: no question to ask.
        if (!preview.elsewhere && !preview.existingImages) {
          setBusy(false)
          apply(path, true)
          return
        }
        setAsk({ path, preview })
        setBusy(false)
      })
      .catch((err: unknown) => {
        setBusy(false)
        setDraft(props.value)
        showError(String(err instanceof Error ? err.message : err))
      })
  }

  const p = ask?.preview
  return (
    <div className="field">
      <span>씬 저장 폴더</span>
      <div className="row">
        <input
          value={draft}
          placeholder="비우면 사진\BABUForge\scenes"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && draft.trim() !== props.value && begin(draft.trim())}
        />
        {draft.trim() !== props.value && (
          <button disabled={busy} onClick={() => begin(draft.trim())}>
            적용
          </button>
        )}
        <button className="ghost" disabled={busy} onClick={() => api.pickFolder().then((r) => r.path && r.path !== props.value && begin(r.path))}>
          찾기
        </button>
        {props.value && (
          <button className="ghost" disabled={busy} title="사진\BABUForge\scenes로 되돌립니다" onClick={() => begin('')}>
            기본값
          </button>
        )}
      </div>
      <small className="muted">
        씬마다 이미지 폴더를 기억해 둡니다. 폴더를 바꿀 때 기존 씬도 옮길지 고릅니다. 다른 프로그램에서 쓰던 씬 폴더(폴더 › 프리셋 › 씬
        구조)를 고르면, 이름이 같은 씬은 그 폴더를 함께 쓰고 그 안의 이미지도 씬에 들어옵니다.
      </small>

      {ask && p && (
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !busy && setAsk(null)}>
          <div className="name-dialog scene-root-dialog" role="dialog" aria-label="씬 저장 폴더 바꾸기">
            <strong>씬 저장 폴더 바꾸기</strong>
            <code className="scene-root-path">{p.root}</code>
            {p.elsewhere > 0 && (
              <p>
                씬 {p.scenes}개 중 {p.elsewhere}개가 다른 폴더에 저장돼 있습니다(이미지 {p.filesToMove}장).
              </p>
            )}
            {p.existingFolders > 0 && (
              <p>
                새 폴더에 같은 이름의 씬 폴더가 이미 {p.existingFolders}개 있습니다
                {p.existingImages > 0 ? `(앱에 아직 없는 이미지 ${p.existingImages}장)` : ''}. 다른 프로그램에서 쓰던 씬 폴더라면 옮기기를
                고르세요. {p.existingImages > 0 ? '그 폴더들을 그대로 함께 쓰고, 안의 이미지도 씬에 넣습니다.' : '그 폴더들을 그대로 함께 씁니다.'}
              </p>
            )}
            <ul className="muted scene-root-notes">
              <li>
                <strong>기존 씬도 옮기기</strong>: 씬 폴더를 새 위치로 옮깁니다. 같은 이름의 폴더가 있으면 그 안으로 합치고, 이름이 겹치는
                파일은 덮어쓰지 않고 번호를 붙입니다. 다른 드라이브로 옮기면 시간이 걸릴 수 있습니다.
              </li>
              <li>
                <strong>새 씬만</strong>: 기존 씬은 지금 폴더에 계속 저장하고, 이제부터 만드는 씬만 새 폴더를 씁니다.
              </li>
            </ul>
            <div className="row spread">
              <span className="muted">{busy ? '옮기는 중…' : ''}</span>
              <div className="row">
                <button className="ghost" disabled={busy} onClick={() => setAsk(null)}>
                  취소
                </button>
                <button className="ghost" disabled={busy} onClick={() => apply(ask.path, false)}>
                  새 씬만
                </button>
                <button disabled={busy} onClick={() => apply(ask.path, true)}>
                  기존 씬도 옮기기
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
