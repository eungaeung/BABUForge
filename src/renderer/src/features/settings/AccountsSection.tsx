import { help } from '../../help/content'
import { useState } from 'react'
import type { AccountResponse, AccountSummary } from '@shared/api'
import type { AppSettings } from '@shared/settings'
import { api } from '../../api'

function subText(a: AccountSummary): string {
  if (a.tokenStatus === 'none') return '토큰 없음'
  if (a.tokenStatus !== 'ok') return '토큰을 읽지 못함'
  const s = a.subscription
  if (!s) return `…${a.tokenHint ?? ''}`
  const gauge = s.usage ? ` · V5 ${s.usage.isNegative ? 0 : Math.max(0, s.usage.percent)}%` : ''
  return `${s.expired ? '구독 만료' : s.tier.toUpperCase()} · ${s.anlas.toLocaleString()} Anlas${gauge} · …${a.tokenHint ?? ''}`
}

/** Settings › NAI 계정: several accounts, the one in use, and automatic switching. */
export function AccountsSection({ account, settings, onSettings }: { account: AccountResponse; settings: AppSettings; onSettings: (p: Partial<AppSettings>) => void }): React.JSX.Element {
  const [label, setLabel] = useState('')
  const [token, setToken] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<{ id: string; label: string } | null>(null)
  const fail = (e: unknown): void => setMsg((e as Error).message)
  const list = account.accounts ?? []
  const registered = list.filter((a) => a.tokenStatus !== 'none')

  return (
    <section className="card">
      <h2>NAI 계정</h2>
      {registered.length > 0 && (
        <div className="account-list">
          {list.map((a) =>
            a.tokenStatus === 'none' ? null : (
              <div key={a.id} className={a.active ? 'account-row active' : 'account-row'}>
                {renaming?.id === a.id ? (
                  <input
                    autoFocus
                    value={renaming.label}
                    onChange={(e) => setRenaming({ id: a.id, label: e.target.value })}
                    onBlur={() => {
                      void api.renameAccount(a.id, renaming.label).catch(fail)
                      setRenaming(null)
                    }}
                    onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
                  />
                ) : (
                  <strong onDoubleClick={() => setRenaming({ id: a.id, label: a.label })} title="더블클릭해서 이름 바꾸기">
                    {a.label}
                  </strong>
                )}
                <span className="muted">{subText(a)}</span>
                <span className="spacer" />
                {a.active ? (
                  <span className="badge">사용 중</span>
                ) : (
                  <button {...help('set.accountUse')} className="ghost small-btn" onClick={() => void api.activateAccount(a.id).catch(fail)}>
                    이 계정 쓰기
                  </button>
                )}
                <button {...help('set.accountRemove')}
                  className={confirm === a.id ? 'danger small-btn' : 'ghost small-btn'}
                  onClick={() => {
                    if (confirm !== a.id) return setConfirm(a.id)
                    setConfirm(null)
                    void api.removeAccount(a.id).catch(fail)
                  }}
                >
                  {confirm === a.id ? '한 번 더 눌러 삭제' : '삭제'}
                </button>
              </div>
            )
          )}
        </div>
      )}
      {registered.length === 0 && <p className="muted">등록된 계정이 없습니다. 아래에 영구 API 토큰을 넣으세요.</p>}
      <div className="row wrap">
        <input {...help('set.accountLabel')} className="account-label" placeholder="이름 (예: 본계정)" value={label} onChange={(e) => setLabel(e.target.value)} />
        <input {...help('set.accountToken')}
          type="password"
          placeholder="pst-로 시작하는 영구 API 토큰"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        <button {...help('set.accountAdd')}
          disabled={!token.trim()}
          onClick={() =>
            api.addAccount(label, token).then(() => {
              setLabel('')
              setToken('')
              setMsg('계정을 추가하고 이 계정으로 바꿨습니다.')
            }, fail)
          }
        >
          계정 추가
        </button>
      </div>
      <label {...help('set.autoSwitch')} className="check">
        <input type="checkbox" checked={settings.autoSwitch} onChange={(e) => onSettings({ autoSwitch: e.target.checked })} />
        <span>V5 Opus 게이지가 바닥나면 게이지가 남은 다른 Opus 계정으로 자동 전환</span>
      </label>
      <div className="row wrap" {...help('set.rotate')}>
        <label className="check">
          <input type="checkbox" checked={settings.rotateOn} onChange={(e) => onSettings({ rotateOn: e.target.checked })} />
          <span>교대 생성: 1장마다 다음 계정으로 바꾸고,</span>
        </label>
        <input
          type="number"
          min={0}
          max={3600}
          className="num-input"
          aria-label="교대 간격(초)"
          value={settings.rotateSec}
          disabled={!settings.rotateOn}
          onChange={(e) => onSettings({ rotateSec: Number(e.target.value) })}
        />
        <span>초 ±</span>
        <input
          type="number"
          min={0}
          max={90}
          className="num-input"
          aria-label="교대 간격 오차(%)"
          value={settings.rotateJitterPct}
          disabled={!settings.rotateOn}
          onChange={(e) => onSettings({ rotateJitterPct: Number(e.target.value) })}
        />
        <span>% 간격으로 보냄</span>
      </div>
      <small className="muted">
        토큰이 있는 계정을 목록 순서대로 1장씩 돌아가며 씁니다. 켜져 있으면 일반 생성 간격 대신 이 간격을 쓰고, 휴식과 하루 한도는 그대로 적용합니다. "무료가 아니면 보내지
        않기"가 켜져 있으면 무료로 만들 수 없는 계정은 건너뜁니다.
        {settings.rotateOn && registered.filter((a) => a.tokenStatus === 'ok').length < 2 ? ' 계정이 둘 이상이어야 동작합니다.' : ''}
      </small>
      <small className="muted" style={{ display: 'block' }}>토큰은 이 PC의 Windows 계정으로 암호화해 계정마다 따로 저장합니다. 백업에는 넣지 않습니다.</small>
      {msg && <p className="note">{msg}</p>}
    </section>
  )
}
