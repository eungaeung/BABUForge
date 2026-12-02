import { help } from '../../help/content'
import { useState } from 'react'
import { ArrowDown, ArrowUp, Eye, EyeOff, Merge, Plus, Trash2, Type } from 'lucide-react'
import { BLEND_MODES, type BlendMode } from './paint'

/** What the panel shows of a layer. */
export interface LayerRow {
  id: number
  name: string
  visible: boolean
  opacity: number
  blend: BlendMode
  /** The layer is text that can still be edited. */
  isText: boolean
}

interface Props {
  /** Bottom layer first. */
  layers: LayerRow[]
  active: number
  open: boolean
  /** In the right wing (otherwise floating over the canvas). */
  docked: boolean
  onOpen: (open: boolean) => void
  onSelect: (id: number) => void
  onAdd: () => void
  onRename: (id: number, name: string) => void
  onChange: (id: number, patch: Partial<Pick<LayerRow, 'visible' | 'opacity' | 'blend'>>) => void
  onMove: (id: number, by: 1 | -1) => void
  onMerge: (id: number) => void
  onRemove: (id: number) => void
}

export function LayerPanel(p: Props): React.JSX.Element {
  const [renaming, setRenaming] = useState<number | null>(null)
  const current = p.layers.find((l) => l.id === p.active)
  const bottom = p.layers[0]?.id === p.active
  return (
    <div className={`paint-layers${p.docked ? ' docked' : ''}${p.open ? '' : ' closed'}`} onDoubleClick={(e) => e.stopPropagation()}>
      <div className="row spread">
        <button {...help('layers.title')} className="link" onClick={() => p.onOpen(!p.open)} aria-expanded={p.open}>
          레이어 {p.layers.length} {p.open ? '▾' : '▸'}
        </button>
        {p.open && (
          <button className="ghost small-btn" onClick={p.onAdd} title="고른 레이어 바로 위에 빈 레이어를 만듭니다">
            <Plus size={14} aria-hidden /> 새 레이어
          </button>
        )}
      </div>
      {p.open && (
        <>
          <div className="layer-list">
            {[...p.layers].reverse().map((l) => (
              <div key={l.id} className={l.id === p.active ? 'layer-row active' : 'layer-row'} onClick={() => p.onSelect(l.id)}>
                <button
                  className="icon"
                  title={l.visible ? '숨기기' : '보이기'}
                  aria-label={l.visible ? '숨기기' : '보이기'}
                  onClick={(e) => {
                    e.stopPropagation()
                    p.onChange(l.id, { visible: !l.visible })
                  }}
                >
                  {l.visible ? <Eye size={14} /> : <EyeOff size={14} />}
                </button>
                {l.isText && (
                  <span className="layer-text" title="고칠 수 있는 글자: 문자 도구로 그림 위의 글자를 누르세요">
                    <Type size={12} aria-hidden />
                  </span>
                )}
                {renaming === l.id ? (
                  <input
                    className="layer-name"
                    autoFocus
                    defaultValue={l.name}
                    onClick={(e) => e.stopPropagation()}
                    onBlur={(e) => {
                      setRenaming(null)
                      if (e.target.value.trim()) p.onRename(l.id, e.target.value.trim().slice(0, 40))
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur()
                      if (e.key === 'Escape') setRenaming(null)
                    }}
                  />
                ) : (
                  <span className="layer-name" title={`${l.name} · 더블클릭해서 이름 바꾸기`} onDoubleClick={() => setRenaming(l.id)}>
                    {l.name}
                  </span>
                )}
                {l.blend !== 'source-over' && <small className="muted">{BLEND_MODES.find((b) => b.id === l.blend)?.label}</small>}
                {l.opacity < 1 && <small className="muted">{Math.round(l.opacity * 100)}%</small>}
              </div>
            ))}
          </div>
          {current && (
            <div className="layer-tools">
              <label {...help('layers.opacity')} className="field">
                <span>불투명도 {Math.round(current.opacity * 100)}%</span>
                <input type="range" min={0} max={100} value={Math.round(current.opacity * 100)} onChange={(e) => p.onChange(p.active, { opacity: Number(e.target.value) / 100 })} />
              </label>
              <div className="row wrap">
                <select value={current.blend} onChange={(e) => p.onChange(p.active, { blend: e.target.value as BlendMode })} title="섞기 방식: 아래 레이어와 섞는 방법" aria-label="섞기 방식">
                  {BLEND_MODES.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.label}
                    </option>
                  ))}
                </select>
                <button className="ghost small-btn" onClick={() => p.onMove(p.active, 1)} title="레이어를 한 칸 위로 (앞쪽으로)" aria-label="위로">
                  <ArrowUp size={14} />
                </button>
                <button className="ghost small-btn" onClick={() => p.onMove(p.active, -1)} title="레이어를 한 칸 아래로 (뒤쪽으로)" aria-label="아래로">
                  <ArrowDown size={14} />
                </button>
                <button className="ghost small-btn" onClick={() => p.onMerge(p.active)} disabled={bottom} title="바로 아래 레이어와 하나로 합칩니다 (되돌리기 가능)" aria-label="아래와 합치기">
                  <Merge size={14} />
                </button>
                <button className="ghost small-btn" onClick={() => p.onRemove(p.active)} disabled={p.layers.length <= 1} title="고른 레이어를 지웁니다 (되돌리기 가능)" aria-label="레이어 삭제">
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
