import { help } from '../../help/content'
import { newBlock, type PromptBlock, type Workspace } from '@shared/workspace'
import { PromptEditor } from '../../components/PromptEditor'
import { duplicateTags } from '@shared/prompt-edit'
import { useMemo, useState } from 'react'
import { GripVertical } from 'lucide-react'

const BLOCK_DRAG = 'application/x-babu-block'

interface Props {
  ws: Workspace
  update: (fn: (ws: Workspace) => Workspace) => void
}

/**
 * The main prompt split into named blocks. Enabled blocks are joined with ", " when sending.
 * The negative prompt stays a single box.
 */
export function BlocksEditor({ ws, update }: Props): React.JSX.Element {
  const setBlock = (id: string, patch: Partial<PromptBlock>): void =>
    update((w) => ({ ...w, blocks: w.blocks.map((b) => (b.id === id ? { ...b, ...patch } : b)) }))

  const move = (index: number, delta: number): void =>
    update((w) => {
      const blocks = [...w.blocks]
      const target = index + delta
      if (target < 0 || target >= blocks.length) return w
      ;[blocks[index], blocks[target]] = [blocks[target]!, blocks[index]!]
      return { ...w, blocks }
    })

  // Tags repeated across the enabled blocks are faded in every block.
  const blockTexts = ws.blocks.filter((b) => b.enabled).map((b) => b.text)
  const dupes = useMemo(() => duplicateTags(blockTexts), [blockTexts.join('\u0000')])

  /** Moves block `from` so it lands before index `to` (in the list before the move). */
  const moveTo = (from: number, to: number): void =>
    update((w) => {
      const blocks = [...w.blocks]
      const [b] = blocks.splice(from, 1)
      if (!b) return w
      blocks.splice(to > from ? to - 1 : to, 0, b)
      return { ...w, blocks }
    })
  // Dragging: only while the grip is held, so text in the box can still be selected.
  const [dragId, setDragId] = useState<string | null>(null)
  const [dropAt, setDropAt] = useState<number | null>(null)

  const remove = (id: string): void => update((w) => ({ ...w, blocks: w.blocks.length > 1 ? w.blocks.filter((b) => b.id !== id) : w.blocks }))

  return (
    <div className="blocks">
      {ws.blocks.map((b, i) => (
        <div
          key={b.id}
          className={`${b.enabled ? 'block' : 'block off'}${dropAt === i ? ' drop-before' : ''}${dropAt === i + 1 && i === ws.blocks.length - 1 ? ' drop-after' : ''}${dragId === b.id ? ' dragging' : ''}`}
          draggable={dragId === b.id}
          onDragStart={(e) => {
            e.dataTransfer.setData(BLOCK_DRAG, String(i))
            e.dataTransfer.effectAllowed = 'move'
          }}
          onDragEnd={() => {
            setDragId(null)
            setDropAt(null)
          }}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes(BLOCK_DRAG)) return
            e.preventDefault()
            const r = e.currentTarget.getBoundingClientRect()
            setDropAt(e.clientY < r.top + r.height / 2 ? i : i + 1)
          }}
          onDrop={(e) => {
            const from = Number(e.dataTransfer.getData(BLOCK_DRAG))
            e.preventDefault()
            const r = e.currentTarget.getBoundingClientRect()
            const to = e.clientY < r.top + r.height / 2 ? i : i + 1
            if (e.dataTransfer.getData(BLOCK_DRAG) !== '' && Number.isInteger(from)) moveTo(from, to)
            setDragId(null)
            setDropAt(null)
          }}
        >
          <div className="block-head">
            <span
              className="block-grip"
              title="끌어서 순서 바꾸기"
              onPointerDown={() => setDragId(b.id)}
              onPointerUp={() => setDragId(null)}
            >
              <GripVertical size={14} />
            </span>
            <button {...help('prompt.fold')} className="icon" onClick={() => setBlock(b.id, { collapsed: !b.collapsed })} aria-label={b.collapsed ? '펼치기' : '접기'}>
              <span className={b.collapsed ? 'chevron' : 'chevron open'}>›</span>
            </button>
            <input {...help('prompt.block')} className="block-name" value={b.name} placeholder={`칸 ${i + 1}`} onChange={(e) => setBlock(b.id, { name: e.target.value })} aria-label="칸 이름" />
            {b.collapsed && <span className="block-preview">{b.text.replace(/\s+/g, ' ').slice(0, 40)}</span>}
            <label {...help('prompt.on')} className="switch" title={b.enabled ? '이 칸 보내기' : '이 칸 빼기'}>
              <input type="checkbox" checked={b.enabled} onChange={(e) => setBlock(b.id, { enabled: e.target.checked })} />
              <span />
            </label>
            <button {...help('prompt.up')} className="icon" onClick={() => move(i, -1)} disabled={i === 0} aria-label="위로">
              ↑
            </button>
            <button {...help('prompt.down')} className="icon" onClick={() => move(i, 1)} disabled={i === ws.blocks.length - 1} aria-label="아래로">
              ↓
            </button>
            <button {...help('prompt.remove')} className="icon" onClick={() => remove(b.id)} disabled={ws.blocks.length === 1} aria-label="칸 삭제">
              ×
            </button>
          </div>
          {!b.collapsed && (
            <PromptEditor value={b.text} onChange={(text) => setBlock(b.id, { text })} rows={i === ws.blocks.length - 1 ? 7 : 3} ariaLabel={b.name || `칸 ${i + 1}`} dupes={b.enabled ? dupes : undefined} />
          )}
        </div>
      ))}
      <button {...help('prompt.add')} className="ghost add-block" onClick={() => update((w) => ({ ...w, blocks: [...w.blocks, newBlock('')] }))}>
        + 칸 추가
      </button>

      <div className="block negative">
        <div className="block-head">
          <button {...help('prompt.fold')}
            className="icon"
            onClick={() => update((w) => ({ ...w, negativeCollapsed: !w.negativeCollapsed }))}
            aria-label={ws.negativeCollapsed ? '펼치기' : '접기'}
          >
            <span className={ws.negativeCollapsed ? 'chevron' : 'chevron open'}>›</span>
          </button>
          <span {...help('prompt.negative')} className="block-title">네거티브</span>
          {ws.negativeCollapsed && <span className="block-preview">{ws.negativePrompt.replace(/\s+/g, ' ').slice(0, 40)}</span>}
        </div>
        {!ws.negativeCollapsed && (
          <PromptEditor value={ws.negativePrompt} onChange={(negativePrompt) => update((w) => ({ ...w, negativePrompt }))} rows={4} ariaLabel="네거티브" />
        )}
      </div>
    </div>
  )
}
