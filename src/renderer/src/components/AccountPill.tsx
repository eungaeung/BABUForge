import { help } from '../help/content'
import { useEffect, useRef, useState } from 'react'
import type { AccountResponse, AccountSummary } from '@shared/api'
import { api } from '../api'
import { showError } from './notices'

function refillText(seconds: number): string {
  if (seconds <= 0) return '충전 멈춤'
  const h = seconds / 3600
  return h >= 1 ? `다음 1%까지 약 ${h.toFixed(1)}시간` : `다음 1%까지 약 ${Math.ceil(seconds / 60)}분`
}

function gaugeOf(a: AccountSummary): string {
  const s = a.subscription
  if (a.tokenStatus !== 'ok') return a.tokenStatus === 'none' ? '토큰 없음' : '토큰을 읽지 못함'
  if (!s) return '확인 전'
  const u = s.usage
  return `${s.expired ? '구독 만료' : s.tier.toUpperCase()} · ${s.anlas.toLocaleString()} Anlas${u ? ` · V5 ${u.isNegative ? 0 : Math.max(0, u.percent)}%` : ''}`
}

/** Account list under the pill: pick the one to use, or refresh. */
function AccountMenu({ account, anchor, onClose }: { account: AccountResponse; anchor: DOMRect; onClose: () => void }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const down = (e: MouseEvent): void => {
      // The pill itself toggles the menu on its own click.
      const t = e.target as Element
      if (!ref.current?.contains(t) && !t.closest?.('.account-pill')) onClose()
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('mousedown', down)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('mousedown', down)
      window.removeEventListener('keydown', key)
    }
  }, [onClose])
  const run = (p: Promise<unknown>): void => {
    onClose()
    p.catch((e: unknown) => showError((e as Error).message))
  }
  const list = (account.accounts ?? []).filter((a) => a.tokenStatus !== 'none')
  return (
    <div ref={ref} className="account-menu" role="menu" style={{ top: anchor.bottom + 4, right: Math.max(8, window.innerWidth - anchor.right) }}>
      {list.map((a) => (
        <button
          key={a.id}
          role="menuitemradio"
          aria-checked={a.active}
          className={a.active ? 'account-menu-item active' : 'account-menu-item'}
          disabled={a.tokenStatus !== 'ok'}
          onClick={() => (a.active ? onClose() : run(api.activateAccount(a.id)))}
        >
          <span className="account-menu-mark" aria-hidden>
            {a.active ? '✓' : ''}
          </span>
          <span className="account-menu-name">{a.label}</span>
          <small>{gaugeOf(a)}</small>
        </button>
      ))}
      <div className="account-menu-sep" />
      <button role="menuitem" className="account-menu-item" onClick={() => run(api.refreshAccount())}>
        <span className="account-menu-mark" aria-hidden />
        <span className="account-menu-name">새로고침</span>
      </button>
    </div>
  )
}

/**
 * Top-bar account state: tier, Anlas, and the V5 Opus gauge. With one account a click refreshes;
 * with several it opens a menu to switch accounts (and refresh).
 */
export function AccountPill({ account }: { account: AccountResponse }): React.JSX.Element {
  const [menu, setMenu] = useState<DOMRect | null>(null)
  if (account.tokenStatus !== 'ok') return <span className="account-pill">NAI 토큰 없음</span>
  const sub = account.subscription
  const many = (account.accounts ?? []).filter((a) => a.tokenStatus === 'ok').length > 1
  const click = (e: React.MouseEvent<HTMLButtonElement>): void => {
    if (!many) return void api.refreshAccount()
    const r = e.currentTarget.getBoundingClientRect()
    setMenu((m) => (m ? null : r))
  }
  const label = account.accounts?.find((a) => a.active)?.label
  const u = sub?.usage
  return (
    <>
      {!sub ? (
        <button className="account-pill warn" title={account.subscriptionError} onClick={click} aria-haspopup={many ? 'menu' : undefined}>
          {many && label && <span>{label}</span>}
          {account.subscriptionError ? '구독 확인 실패 · 다시 시도' : '구독 확인 중…'}
        </button>
      ) : (
        <button {...help('app.account')} className="account-pill ok" title={many ? '계정 바꾸기 · 새로고침' : '눌러서 새로고침'} onClick={click} aria-haspopup={many ? 'menu' : undefined} aria-expanded={many ? !!menu : undefined}>
          {many && label && <span>{label}</span>}
          <span>{sub.expired ? '구독 만료' : sub.tier.toUpperCase()}</span>
          <span>{sub.anlas.toLocaleString()} Anlas</span>
          {u && (
            <span title={refillText(u.timeUntilNextPercent)}>
              V5 {u.isNegative ? 0 : Math.max(0, u.percent)}%{u.purchasedPercent > 0 ? ` +${u.purchasedPercent}%` : ''}
            </span>
          )}
          {many && <span aria-hidden>▾</span>}
        </button>
      )}
      {menu && <AccountMenu account={account} anchor={menu} onClose={() => setMenu(null)} />}
    </>
  )
}
