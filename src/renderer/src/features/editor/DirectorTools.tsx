import { help } from '../../help/content'
import { useEffect, useState } from 'react'
import type { AccountResponse } from '@shared/api'
import { directorCost, type DirectorTool } from '@shared/nai/cost'
import { DEFRY_LABEL, DIRECTOR_TOOLS, EMOTION_LABEL, EMOTIONS } from '@shared/director'
import { api, goToTab, onCoreEvent, openMaskEditor } from '../../api'
import { useAsI2I } from '../../mainWorkspace'
import { useLocal } from '../../hooks/useLocal'

export interface DirectorChoice {
  tool: DirectorTool
  prompt: string
  emotion: string
  defry: number
}

export const DEFAULT_DIRECTOR: DirectorChoice = { tool: 'upscale', prompt: '', emotion: 'happy', defry: 0 }

/** The director tool settings remembered between sessions. */
export function useDirectorChoice(): [DirectorChoice, (patch: Partial<DirectorChoice>) => void] {
  const [choice, setChoice] = useLocal<DirectorChoice>('babu.editor.director', DEFAULT_DIRECTOR)
  return [choice, (patch) => setChoice((c) => ({ ...c, ...patch }))]
}

/**
 * Left-wing panel of the Editor's director mode: NovelAI tools with their Anlas cost for the
 * image in the big view, tool options, and "continue in Main" shortcuts.
 */
export function DirectorPanel(props: {
  current: string | null
  choice: DirectorChoice
  onChoice: (patch: Partial<DirectorChoice>) => void
  onRun: () => void
  running: boolean
  onError: (m: string) => void
}): React.JSX.Element {
  const { current, choice } = props
  const [size, setSize] = useState<{ width: number; height: number } | null>(null)
  const [account, setAccount] = useState<AccountResponse | null>(null)

  useEffect(() => {
    void api.getAccount().then(setAccount, () => setAccount(null))
    return onCoreEvent((e) => {
      if (e.type === 'account') setAccount(e.account)
    })
  }, [])
  useEffect(() => {
    setSize(null)
    if (current) api.sourceFromImage({ path: current }).then((r) => setSize({ width: r.width, height: r.height }), () => setSize(null))
  }, [current])

  const sub = account?.subscription ?? null
  const costOf = (tool: DirectorTool): string => {
    if (!size) return '-'
    const n = directorCost(tool, size.width, size.height, sub)
    return n === 0 ? '무료' : `${n} Anlas`
  }

  return (
    <>
      <section className="opt-group">
        <h3>AI 편집 (NovelAI)</h3>
        {!current && <small className="muted">가운데 목록에서 이미지를 고르세요.</small>}
        <div className="director-list">
          {DIRECTOR_TOOLS.map((t) => (
            <button
              key={t.id}
              className={choice.tool === t.id ? 'director-tool active' : 'director-tool'}
              onClick={() => props.onChoice({ tool: t.id })}
              onDoubleClick={() => {
                props.onChoice({ tool: t.id })
                if (current && !props.running) props.onRun()
              }}
              title={`${t.label}\n${t.hint}\n클릭: 고르기 · 더블클릭: 바로 실행`}
            >
              <span className="dt-name">{t.label}</span>
              <span className="dt-cost">{costOf(t.id)}</span>
              <small className="dt-hint">{t.hint}</small>
            </button>
          ))}
        </div>
        {size && (
          <small className="muted">
            {size.width}×{size.height} 기준. 비용은 NovelAI 웹과 같은 방식으로 계산한 예상값입니다.
          </small>
        )}
      </section>

      {(choice.tool === 'colorize' || choice.tool === 'emotion') && (
        <section className="opt-group">
          <h3>{choice.tool === 'colorize' ? '색칠 설정' : '표정 설정'}</h3>
          {choice.tool === 'emotion' && (
            <label {...help('dir.emotion')} className="field">
              <span>표정</span>
              <select value={choice.emotion} onChange={(e) => props.onChoice({ emotion: e.target.value })}>
                {EMOTIONS.map((e) => (
                  <option key={e} value={e}>
                    {EMOTION_LABEL[e]} ({e})
                  </option>
                ))}
              </select>
            </label>
          )}
          <label {...help('dir.prompt')} className="field">
            <span>{choice.tool === 'colorize' ? '프롬프트 (색 유도, 선택)' : '추가 프롬프트 (선택)'}</span>
            <textarea rows={2} value={choice.prompt} onChange={(e) => props.onChoice({ prompt: e.target.value })} placeholder={choice.tool === 'colorize' ? '예: blue hair, red eyes' : ''} />
          </label>
          <label {...help('dir.defry')} className="field">
            <span>변화 약하게: {DEFRY_LABEL[choice.defry]}</span>
            <input type="range" min={0} max={5} step={1} value={choice.defry} onChange={(e) => props.onChoice({ defry: Number(e.target.value) })} />
          </label>
        </section>
      )}

      <section className="opt-group">
        <h3>메인에서 이어서</h3>
        <div className="row wrap">
          <button {...help('dir.i2i')}
            className="ghost"
            disabled={!current}
            onClick={() => current && useAsI2I({ path: current }).then(() => goToTab('main'), (e: unknown) => props.onError((e as Error).message))}
          >
            I2I로 보내기
          </button>
          <button {...help('dir.inpaint')} className="ghost" disabled={!current} onClick={() => current && openMaskEditor(current)}>
            인페인팅…
          </button>
        </div>
        <small className="muted">무료 도구(모자이크·블러 등)는 "그림" 모드에 있습니다.</small>
      </section>
    </>
  )
}
