import { help } from '../../help/content'
import { useState } from 'react'
import type { EaeFolderCheck, Nais3ImportOptions, Nais3ImportReport, Nais3Summary } from '@shared/nais3-import'
import { api } from '../../api'

/** Settings card: pick a NAIS3 backup JSON, see what is in it, choose parts, import. */
export function ImportNais3(): React.JSX.Element {
  const [data, setData] = useState<unknown>(null)
  const [fileName, setFileName] = useState('')
  const [summary, setSummary] = useState<Nais3Summary | null>(null)
  const [opts, setOpts] = useState<Nais3ImportOptions>({
    characters: true,
    fragments: true,
    main: false,
    scenes: true,
    references: true,
    vibes: true,
    eaeFolders: false,
    eaeDbPath: ''
  })
  const [eae, setEae] = useState<EaeFolderCheck | null>(null)

  /** Reads the EAE DB (read-only) and turns folder restore on when it covers the backup. */
  const checkEae = async (json: unknown, path: string): Promise<void> => {
    try {
      const r = await api.checkEaeFolders(json, path)
      setEae(r)
      setOpts((o) => ({ ...o, eaeDbPath: path, eaeFolders: r.ok && r.matched > 0 }))
    } catch (e) {
      setEae({ path, ok: false, error: (e as Error).message, folders: 0, matched: 0, missing: [] })
      setOpts((o) => ({ ...o, eaeFolders: false }))
    }
  }
  const [busy, setBusy] = useState(false)
  const [report, setReport] = useState<Nais3ImportReport | null>(null)
  const [error, setError] = useState<string | null>(null)

  const pick = async (file: File): Promise<void> => {
    setError(null)
    setReport(null)
    setSummary(null)
    setFileName(file.name)
    try {
      const json = JSON.parse(await file.text()) as unknown
      const s = await api.previewNais3(json)
      setData(json)
      setSummary(s)
      setOpts((o) => ({ ...o, main: s.hasMain && o.main }))
      setEae(null)
      if (s.presetFolders > 0) void checkEae(json, '')
    } catch (e) {
      setData(null)
      setError(e instanceof SyntaxError ? 'JSON 파일을 읽지 못했습니다.' : (e as Error).message)
    }
  }

  const run = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      setReport(await api.importNais3(data, opts))
      setData(null)
      setSummary(null)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const option = (key: 'characters' | 'fragments' | 'main' | 'scenes' | 'references' | 'vibes', label: string, detail: string, disabled = false): React.JSX.Element => (
    <label className="field check">
      <input type="checkbox" checked={opts[key]} disabled={disabled} onChange={(e) => setOpts((o) => ({ ...o, [key]: e.target.checked }))} />
      <span>
        {label} <small className="muted">{detail}</small>
      </span>
    </label>
  )

  return (
    <section className="card">
      <h2>NAIS3 백업 가져오기</h2>
      <p className="muted">NAIS3의 설정 › 저장 › 데이터 백업 내보내기로 만든 JSON 파일을 불러옵니다. 지금 데이터는 지우지 않고 더합니다.</p>
      <label {...help('set.nais3')} className="file-pick">
        <input
          type="file"
          accept=".json,application/json"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void pick(f)
            e.target.value = ''
          }}
        />
        <span className="ghost-btn">파일 고르기</span>
        <span className="muted">{fileName || '선택한 파일 없음'}</span>
      </label>

      {summary && (
        <div className="import-box">
          {option('characters', '캐릭터', `${summary.characters}개 · 폴더 ${summary.characterFolders}개`)}
          {option(
            'fragments',
            '조각',
            `${summary.fragments}개 · 폴더 ${summary.fragmentFolders}개${summary.fragmentConflicts.length ? ` · 같은 이름 ${summary.fragmentConflicts.length}개는 건너뜀` : ''}`
          )}
          {option('scenes', '씬 프리셋과 씬', `프리셋 ${summary.presets}개 · 씬 ${summary.scenes}개 · 예약 있는 씬 ${summary.reservedScenes}개`)}
          {option('references', '레퍼런스', `${summary.references}개 (이미지 포함)`)}
          {option('vibes', '바이브', `${summary.vibes}개 · 폴더 ${summary.vibeFolders}개 (이미지·강도·정보 추출, 인코딩 제외)`)}
          {option('main', '메인 프롬프트와 파라미터', '지금 메인 모드의 프롬프트·네거티브·켠 캐릭터·파라미터를 덮어씀', !summary.hasMain)}
          {summary.presetFolders > 0 && opts.scenes && (
            <div className="eae-box">
              <p className="note">백업에는 씬 프리셋 폴더의 이름이 없습니다 (폴더 번호 {summary.presetFolders}개만 있음).</p>
              <label className="field check">
                <input
                  type="checkbox"
                  checked={opts.eaeFolders}
                  disabled={!eae?.ok}
                  onChange={(e) => setOpts((o) => ({ ...o, eaeFolders: e.target.checked }))}
                />
                <span>
                  NAIS3 앱 데이터에서 폴더 이름과 구조 복원 <small className="muted">(읽기만 하고 고치지 않음)</small>
                </span>
              </label>
              <div className="row">
                <input
                  placeholder={eae?.path || 'NAIS3 데이터 파일 경로 (nais3.db)'}
                  value={opts.eaeDbPath}
                  onChange={(e) => setOpts((o) => ({ ...o, eaeDbPath: e.target.value }))}
                  spellCheck={false}
                />
                <button className="ghost" onClick={() => void checkEae(data, opts.eaeDbPath)}>
                  다시 확인
                </button>
              </div>
              {eae &&
                (eae.ok ? (
                  <small className="muted">
                    폴더 {eae.folders}개 찾음 · 프리셋 폴더 번호 {eae.matched}/{eae.matched + eae.missing.length}개 일치
                    {eae.missing.length > 0 && ` · 없는 번호 ${eae.missing.join(', ')}는 "NAIS3 폴더 N"으로 만듦`}
                  </small>
                ) : (
                  <small className="error-text">{eae.error}</small>
                ))}
              {!opts.eaeFolders && <small className="muted">끄면 폴더 번호별로 "NAIS3 폴더 N" 폴더에 묶어 넣습니다.</small>}
            </div>
          )}
          {summary.promptPresets > 0 && <p className="note">지원하지 않아 건너뛰는 항목: 프롬프트 프리셋 {summary.promptPresets}개</p>}
          <p className="note">같은 파일을 두 번 가져오면 항목이 두 벌 생깁니다.</p>
          <button onClick={() => void run()} disabled={busy || !(opts.characters || opts.fragments || opts.main || opts.scenes || opts.references || opts.vibes)}>
            {busy ? '가져오는 중…' : '가져오기'}
          </button>
        </div>
      )}

      {report && (
        <div className="import-box">
          <strong>가져오기 완료</strong>
          <span>
            캐릭터 {report.characters} · 조각 {report.fragments} · 프리셋 {report.presets} · 씬 {report.scenes} · 레퍼런스 {report.references} · 바이브 {report.vibes}
            {report.mainReplaced && ' · 메인 프롬프트 교체됨'}
          </span>
          {report.warnings.map((w) => (
            <small key={w} className="muted">
              · {w}
            </small>
          ))}
        </div>
      )}
      {error && <p className="note error-text">{error}</p>}
    </section>
  )
}
