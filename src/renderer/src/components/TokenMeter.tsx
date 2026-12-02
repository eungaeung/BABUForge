import { help } from '../help/content'
import { useEffect, useState } from 'react'
import type { Workspace } from '@shared/workspace'
import type { TokenCount } from '@shared/prompt-suggest'
import { api, onCoreEvent } from '../api'
import { parsePicks, stripPicks, type PickPart } from '@shared/fragments'

type SceneInput = Parameters<typeof api.countTokens>[1]

/**
 * Prompt token counts (base prompt with quality tags plus character prompts, counted offline)
 * and the text that would be sent. Recounts a moment after the last edit.
 */
export function usePromptCount(ws: Workspace, scene?: SceneInput, picks?: Record<string, number>): { count: TokenCount | null; error: string | null } {
  const [count, setCount] = useState<TokenCount | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const key = JSON.stringify([ws.blocks, ws.negativePrompt, ws.characterIds, ws.params.model, ws.params.qualityToggle, ws.params.ucPreset, ws.params.transparentBackground, scene, picks])

  // Character or fragment edits change the count without changing this workspace.
  useEffect(
    () =>
      onCoreEvent((e) => {
        if (e.type === 'tree' && (e.kind === 'character' || e.kind === 'fragment')) setTick((t) => t + 1)
      }),
    []
  )

  useEffect(() => {
    let live = true
    const t = window.setTimeout(() => {
      api.countTokens(ws, scene, picks ? { picks, mark: true } : undefined).then(
        (c) => {
          if (!live) return
          setCount(c)
          setError(null)
        },
        (e: unknown) => live && setError((e as Error).message)
      )
    }, 300)
    return () => {
      live = false
      window.clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick])
  return { count, error }
}

/** Token bar against the model limit. */
export function TokenMeter({ ws, scene }: { ws: Workspace; scene?: SceneInput }): React.JSX.Element | null {
  const { count, error } = usePromptCount(ws, scene)

  if (error) return <div className="token-meter error" title={error}>토큰 수를 세지 못했습니다</div>
  if (!count) return null
  const over = count.total > count.limit
  const pct = Math.min(100, (count.total / count.limit) * 100)
  const detail = [
    `기본 ${count.base}`,
    ...count.characters.map((n, i) => `캐릭터 ${i + 1}: ${n}`),
    `네거티브 ${count.negative}`,
    `${count.tokenizer === 'qwen' ? 'Qwen 3.5' : 'T5'} 토크나이저 추정치 (품질 태그 포함, 조각은 첫 항목 기준)`
  ].join('\n')
  return (
    <div className={over ? 'token-meter over' : 'token-meter'} title={detail}>
      <div className="token-bar">
        <span style={{ width: `${pct}%` }} />
      </div>
      <span className="token-num">
        토큰 {count.total.toLocaleString()} / {count.limit.toLocaleString()}
        {count.characters.length > 0 && <span className="muted"> (캐릭터 {count.characters.reduce((a, b) => a + b, 0)})</span>}
      </span>
      {over && <span className="token-warn">한도 초과: 뒷부분이 잘릴 수 있습니다</span>}
    </div>
  )
}

/** Text with random-fragment picks shown as buttons that re-roll that one choice. */
function PickText({ text, onPick }: { text: string; onPick: (occurrence: number, count: number, index: number) => void }): React.JSX.Element {
  const render = (parts: PickPart[], key: string): React.ReactNode[] =>
    parts.map((p, i) =>
      typeof p === 'string' ? (
        <span key={`${key}-${i}`}>{p}</span>
      ) : (
        <span
          key={`${key}-${i}`}
          className="fp-pick"
          role="button"
          tabIndex={0}
          title={`무작위 조각 (${p.count}개 중 ${p.index + 1}번째) · 눌러서 다른 것으로 바꾸기`}
          onClick={(e) => {
            e.stopPropagation()
            onPick(p.occurrence, p.count, p.index)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              onPick(p.occurrence, p.count, p.index)
            }
          }}
        >
          {render(p.parts, `${key}-${i}`)}
        </span>
      )
    )
  return <>{render(parsePicks(text), 'p')}</>
}

/** "최종 프롬프트": what would be sent, after fragments, quality tags and the scene line. */
export function FinalPrompt({ ws, scene }: { ws: Workspace; scene?: SceneInput }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  // Random fragments: choice number → option shown. Clicking a choice picks another option.
  const [picks, setPicks] = useState<Record<string, number>>({})
  const { count } = usePromptCount(ws, scene, open ? picks : undefined)
  const t = count?.texts
  const reroll = (occurrence: number, n: number, index: number): void => {
    if (n < 2) return
    const next = (index + 1 + Math.floor(Math.random() * (n - 1))) % n
    setPicks((p) => ({ ...p, [String(occurrence)]: next }))
  }
  const copy = (): void => {
    if (!t) return
    const parts = [t.base, ...t.characters.map((c, i) => `[캐릭터 ${i + 1}] ${c}`), `[네거티브] ${t.negative}`]
    void navigator.clipboard.writeText(stripPicks(parts.join('\n\n')))
  }
  const hasPicks = !!t && [t.base, t.negative, ...t.characters].some((x) => x.includes('\uE000'))
  return (
    <div className="final-prompt">
      <div className="row spread">
        <button {...help('prompt.final')} className="link" onClick={() => setOpen((o) => !o)}>
          {open ? '▾' : '▸'} 최종 프롬프트 (보낼 내용)
        </button>
        {open && t && (
          <button {...help('prompt.finalCopy')} className="ghost small-btn" onClick={copy}>
            복사
          </button>
        )}
      </div>
      {open && t && (
        <div className="final-body">
          <pre>{t.base ? <PickText text={t.base} onPick={reroll} /> : '(비어 있음)'}</pre>
          {t.characters.map((c, i) => (
            <div key={i}>
              <span className="muted">캐릭터 {i + 1}</span>
              <pre>
                <PickText text={c} onPick={reroll} />
              </pre>
              {t.characterNegatives[i] && (
                <pre className="neg">
                  <PickText text={t.characterNegatives[i]} onPick={reroll} />
                </pre>
              )}
            </div>
          ))}
          <span className="muted">네거티브</span>
          <pre className="neg">{t.negative ? <PickText text={t.negative} onPick={reroll} /> : '(비어 있음)'}</pre>
          {hasPicks && (
            <small className="muted">
              색이 다른 부분은 무작위 조각입니다. 누르면 다른 것으로 바꿔 볼 수 있습니다(미리보기만, 실제 생성은 매번 새로 뽑습니다).{' '}
              {Object.keys(picks).length > 0 && (
                <button className="link" onClick={() => setPicks({})}>
                  처음대로
                </button>
              )}
            </small>
          )}
        </div>
      )}
    </div>
  )
}
