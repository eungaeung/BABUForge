import { useState } from 'react'
import { Clapperboard, FolderOpen, House, Paintbrush, Settings, type LucideIcon } from 'lucide-react'
import type { AccountResponse } from '@shared/api'
import type { AppSettings } from '@shared/settings'
import { api, goToTab } from '../api'

const TOUR: { name: string; icon: LucideIcon; what: string }[] = [
  { name: '메인', icon: House, what: '프롬프트를 적고 이미지를 만듭니다. 캐릭터 · 조각 · 레퍼런스 · 바이브는 왼쪽 아래에서 엽니다.' },
  { name: '씬', icon: Clapperboard, what: '프리셋 하나에 장면을 여러 개 두고, 예약한 장 수만큼 한꺼번에 만듭니다.' },
  { name: '편집기', icon: Paintbrush, what: '업스케일, 형식 변환, 그림(브러시 · 문자 · 필터 · 변형), 디렉터 도구를 씁니다.' },
  { name: '라이브러리', icon: FolderOpen, what: '만든 이미지를 폴더로 정리하고, 프롬프트나 캐릭터로 찾습니다.' },
  { name: '설정', icon: Settings, what: '계정, 생성 속도, 저장 방식, 단축키, 백업을 바꿉니다.' }
]

/** Opens the first-start guide again. */
export function openOnboarding(): void {
  window.dispatchEvent(new Event('babu:onboarding'))
}

/**
 * First start: NAI token, where images are saved, and bringing data over (backup restore or a
 * NAIS3 backup). Skippable; it does not come back once finished or skipped.
 */
export function Onboarding({ settings, account, onDone }: { settings: AppSettings; account: AccountResponse; onDone: () => void }): React.JSX.Element {
  const [step, setStep] = useState(0)
  const [label, setLabel] = useState('')
  const [token, setToken] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const hasToken = account.tokenStatus === 'ok'
  const finish = (): void => {
    void api.updateSettings({ onboarded: true })
    onDone()
  }
  const steps = ['NAI 계정', '저장 폴더', '기존 데이터', '화면 안내']
  return (
    <div className="modal-backdrop">
      <div className="onboarding" role="dialog" aria-label="처음 설정">
        <div className="row spread">
          <strong>BABUForge 시작하기</strong>
          <button className="link" onClick={finish}>
            건너뛰기
          </button>
        </div>
        <ol className="onboard-steps">
          {steps.map((s, i) => (
            <li key={s} className={i === step ? 'on' : i < step ? 'done' : ''}>
              {s}
            </li>
          ))}
        </ol>

        {step === 0 && (
          <div className="onboard-body">
            <p>NovelAI의 영구 API 토큰(pst-…)을 넣으면 생성할 수 있습니다. 토큰은 이 PC의 Windows 계정으로 암호화해 저장합니다.</p>
            <p className="muted">NovelAI 웹 › 설정 › 계정 › "Get Persistent API Token"에서 만들 수 있습니다.</p>
            {hasToken ? (
              <p className="note">토큰이 등록되어 있습니다.</p>
            ) : (
              <div className="row wrap">
                <input className="account-label" placeholder="이름 (예: 본계정)" value={label} onChange={(e) => setLabel(e.target.value)} />
                <input type="password" placeholder="pst-로 시작하는 토큰" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" spellCheck={false} />
                <button disabled={!token.trim()} onClick={() => api.addAccount(label, token).then(() => (setToken(''), setMsg('등록했습니다.')), (e: unknown) => setMsg((e as Error).message))}>
                  등록
                </button>
              </div>
            )}
          </div>
        )}

        {step === 1 && (
          <div className="onboard-body">
            <p>메인에서 만든 이미지는 아래 폴더 안에 날짜별 폴더로 저장됩니다. 씬 이미지는 씬 저장 폴더에 프리셋·씬 이름 폴더로 저장됩니다.</p>
            <label className="field">
              <span>메인 저장 폴더</span>
              <div className="row">
                <input value={settings.basicSaveDir} placeholder="비우면 사진\BABUForge\basic" onChange={(e) => void api.updateSettings({ basicSaveDir: e.target.value })} />
                <button className="ghost" onClick={() => api.pickFolder().then((r) => void (r.path && api.updateSettings({ basicSaveDir: r.path })))}>
                  찾기
                </button>
              </div>
            </label>
            <label className="field">
              <span>씬 저장 폴더</span>
              <div className="row">
                <input value={settings.sceneSaveDir} placeholder="비우면 사진\BABUForge\scenes" onChange={(e) => void api.updateSettings({ sceneSaveDir: e.target.value })} />
                <button className="ghost" onClick={() => api.pickFolder().then((r) => void (r.path && api.updateSettings({ sceneSaveDir: r.path })))}>
                  찾기
                </button>
              </div>
            </label>
            <p className="muted">나중에 설정과 라이브러리에서 바꿀 수 있습니다.</p>
          </div>
        )}

        {step === 2 && (
          <div className="onboard-body">
            <p>다른 곳에서 쓰던 데이터가 있으면 가져올 수 있습니다.</p>
            <ul>
              <li>
                <strong>BABUForge 백업</strong>: 다른 PC나 개발 실행에서 만든 백업 ZIP을 설정 › 백업 › "백업에서 복원"으로 넣습니다.
              </li>
              <li>
                <strong>NAIS3 백업</strong>: NAIS3의 데이터 백업 JSON을 설정 › "NAIS3 백업 가져오기"로 넣습니다.
              </li>
            </ul>
            <button
              className="ghost"
              onClick={() => {
                finish()
                goToTab('settings')
              }}
            >
              설정으로 가기
            </button>
          </div>
        )}

        {step === 3 && (
          <div className="onboard-body">
            <dl className="onboard-tour">
              {TOUR.map((t) => (
                <div key={t.name}>
                  <dt>
                    <t.icon size={16} aria-hidden /> {t.name}
                  </dt>
                  <dd>{t.what}</dd>
                </div>
              ))}
            </dl>
            <p className="muted">
              버튼이나 설정에 마우스를 잠시 올려 두면 설명과 쓰는 법이 나옵니다. 이미지를 우클릭하거나 끌어다 놓으면 할 수 있는 일이 많습니다. 단축키는 오른쪽 위 <strong>?</strong>에서 볼 수 있습니다. 이 안내는 설정 목차 아래에서 다시 열 수 있습니다.
            </p>
          </div>
        )}

        {msg && <small className="muted">{msg}</small>}
        <div className="row spread">
          <button className="ghost" onClick={() => setStep((s) => s - 1)} disabled={step === 0}>
            이전
          </button>
          {step < steps.length - 1 ? <button onClick={() => setStep((s) => s + 1)}>다음</button> : <button onClick={finish}>시작하기</button>}
        </div>
      </div>
    </div>
  )
}
