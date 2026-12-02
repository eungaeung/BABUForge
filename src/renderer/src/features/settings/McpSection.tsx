import { help } from '../../help/content'
import { useEffect, useState } from 'react'
import type { McpState } from '@shared/api'
import type { AppSettings } from '@shared/settings'
import { api, onCoreEvent } from '../../api'

/** Settings › AI 도구 연결 (MCP): turn the endpoint on, show how to connect a client. */
export function McpSection({ settings, onSettings }: { settings: AppSettings; onSettings: (p: Partial<AppSettings>) => void }): React.JSX.Element {
  const [state, setState] = useState<McpState | null>(null)
  const [show, setShow] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)

  useEffect(() => {
    void api.mcpState().then(setState, () => setState(null))
    return onCoreEvent((e) => {
      if (e.type === 'mcp') setState(e.state)
    })
  }, [])

  const copy = (label: string, value: string): void => {
    void navigator.clipboard.writeText(value).then(() => {
      setCopied(label)
      setTimeout(() => setCopied(null), 1500)
    })
  }
  const url = state?.url ?? `http://127.0.0.1:${settings.mcpPort}/mcp`
  const key = state?.key ?? ''
  const claudeCode = `claude mcp add --transport http babuforge ${url} --header "Authorization: Bearer ${key}"`
  const json = JSON.stringify({ mcpServers: { babuforge: { type: 'http', url, headers: { Authorization: `Bearer ${key}` } } } }, null, 2)

  return (
    <section className="card">
      <h2>AI 도구 연결 (MCP)</h2>
      <p className="muted">
        Claude 같은 AI 도구가 BABUForge를 직접 다루게 합니다: 캐릭터·조각 목록 읽기, 비용 견적, 생성, 진행 확인, 결과 이미지 보기. 이 PC 안(127.0.0.1)에서만 열리고, 아래 키가 있어야 접속됩니다.
      </p>
      <label {...help('set.mcpOn')} className="check">
        <input type="checkbox" checked={settings.mcpOn} onChange={(e) => onSettings({ mcpOn: e.target.checked })} />
        <span>MCP 켜기</span>
        {state && settings.mcpOn && <span className={state.running ? 'badge' : 'badge warn'}>{state.running ? '연결 대기 중' : '열리지 않음'}</span>}
      </label>
      {state?.error && <p className="error-text">{state.error}</p>}
      <div className="row wrap">
        <span>포트</span>
        <input {...help('set.mcpPort')} type="number" className="num-input" min={1024} max={65535} value={settings.mcpPort} onChange={(e) => onSettings({ mcpPort: Number(e.target.value) })} />
        <label {...help('set.mcpPaid')} className="check">
          <input type="checkbox" checked={settings.mcpAllowPaid} onChange={(e) => onSettings({ mcpAllowPaid: e.target.checked })} />
          <span>Anlas가 드는 생성도 허용 (끄면 무료 범위만)</span>
        </label>
      </div>
      {settings.mcpOn && state && (
        <div className="mcp-connect">
          <div className="row wrap">
            <code className="mcp-url">{url}</code>
            <button {...help('set.mcpCopy')} className="ghost small-btn" onClick={() => copy('url', url)}>
              {copied === 'url' ? '복사됨' : '주소 복사'}
            </button>
          </div>
          <div className="row wrap">
            <code className="mcp-key">{show ? key : '•'.repeat(24)}</code>
            <button {...help('set.mcpShow')} className="ghost small-btn" onClick={() => setShow((v) => !v)}>
              {show ? '숨기기' : '키 보기'}
            </button>
            <button {...help('set.mcpCopy')} className="ghost small-btn" onClick={() => copy('key', key)}>
              {copied === 'key' ? '복사됨' : '키 복사'}
            </button>
            <button {...help('set.mcpNewKey')} className="ghost small-btn" onClick={() => void api.regenerateMcpKey().then(setState)}>
              새 키 만들기
            </button>
          </div>
          <span className="muted">Claude Code에 연결하는 명령:</span>
          <div className="row">
            <code className="mcp-snippet">{show ? claudeCode : claudeCode.replace(key, '••••')}</code>
            <button {...help('set.mcpCopy')} className="ghost small-btn" onClick={() => copy('cmd', claudeCode)}>
              {copied === 'cmd' ? '복사됨' : '복사'}
            </button>
          </div>
          <span className="muted">설정 파일(JSON)로 넣는 도구용:</span>
          <div className="row">
            <pre className="mcp-snippet">{show ? json : json.replace(key, '••••')}</pre>
            <button {...help('set.mcpCopy')} className="ghost small-btn" onClick={() => copy('json', json)}>
              {copied === 'json' ? '복사됨' : '복사'}
            </button>
          </div>
          <small className="muted">키는 비밀번호처럼 다루세요. 새 키를 만들면 예전 키로는 접속되지 않습니다.</small>
        </div>
      )}
    </section>
  )
}
