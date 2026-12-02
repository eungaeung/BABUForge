import { help } from '../../help/content'
import { useMemo, useState } from 'react'
import { X } from 'lucide-react'
import { buildTree, filterTree, type TreeItem, type TreeNode } from '@shared/tree'
import { characterThumbUrl } from '../../api'
import { useTree } from '../../components/tree/useTree'
import '../../components/tree/tree.css'
import { useLocal } from '../../hooks/useLocal'

interface Props {
  /** Card ids. */
  selected: number[]
  /** Only images with all of them (otherwise any of them). */
  all: boolean
  onChange: (patch: { characters?: number[]; charactersAll?: boolean }) => void
}

const itemsIn = (n: TreeNode): number[] => (n.type === 'item' ? [n.item.id] : n.children.flatMap(itemsIn))

/**
 * Library search by character: the card folders with checkboxes. A folder's checkbox switches
 * everything in it; with a search text it only covers what is shown.
 */
export function CharacterFilter({ selected, all, onChange }: Props): React.JSX.Element {
  const { data } = useTree('character')
  const [text, setText] = useState('')
  // Folded here only; the character panel keeps its own.
  const [folded, setFolded] = useLocal<Record<string, boolean>>('babu.library.charactersFolded', {})
  const q = text.trim().toLowerCase()
  const nodes = useMemo(() => {
    const tree = buildTree(data)
    return q ? filterTree(tree, q) : tree
  }, [data, q])
  const shown = nodes.flatMap(itemsIn)
  // Cards that were deleted meanwhile no longer count.
  const chosen = data.items.filter((i) => selected.includes(i.id))
  const on = new Set(chosen.map((i) => i.id))

  const set = (ids: number[], value: boolean): void => {
    const rest = [...on].filter((id) => !ids.includes(id))
    onChange({ characters: value ? [...rest, ...ids] : rest })
  }
  const check = (ids: number[], label: string): React.JSX.Element => {
    const n = ids.filter((id) => on.has(id)).length
    return (
      <input
        type="checkbox"
        aria-label={label}
        checked={ids.length > 0 && n === ids.length}
        disabled={!ids.length}
        ref={(el) => {
          if (el) el.indeterminate = n > 0 && n < ids.length
        }}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => set(ids, e.target.checked)}
      />
    )
  }
  const itemRow = (item: TreeItem): React.JSX.Element => (
    <li key={`i${item.id}`}>
      <label className="tree-row item">
        {check([item.id], item.name)}
        {item.thumb && <img className="char-thumb" src={characterThumbUrl(item.id, item.thumb, 64)} alt="" loading="lazy" draggable={false} />}
        <span className="name">{item.name}</span>
      </label>
    </li>
  )
  const row = (n: TreeNode): React.JSX.Element => {
    if (n.type === 'item') return itemRow(n.item)
    const f = n.folder
    // A search shows everything it found.
    const open = q !== '' || !folded[f.id]
    return (
      <li key={`f${f.id}`}>
        <div className="tree-row folder" onClick={() => setFolded((x) => ({ ...x, [f.id]: !x[f.id] }))} aria-expanded={open}>
          <span className={open ? 'chevron open' : 'chevron'} aria-hidden>
            ›
          </span>
          {check(itemsIn(n), `${f.name} 폴더 전체`)}
          {f.color && <span className={`color-bar c-${f.color}`} />}
          <span className="name">{f.name}</span>
          <span className="count">{n.itemCount}</span>
        </div>
        {open && n.children.length > 0 && <ul className="tree-children">{n.children.map(row)}</ul>}
      </li>
    )
  }

  return (
    <div className="field char-filter">
      <div className="row spread">
        <span>캐릭터{chosen.length > 0 && ` (${chosen.length}명)`}</span>
        {chosen.length > 0 && (
          <button {...help('find.clearCharacters')} className="link" onClick={() => onChange({ characters: [] })}>
            모두 해제
          </button>
        )}
      </div>
      {chosen.length > 0 && (
        <div className="chips">
          {chosen.map((c) => (
            <button key={c.id} className="chip on" onClick={() => set([c.id], false)} title={`${c.name} 빼기`}>
              {c.name} <X size={11} aria-hidden />
            </button>
          ))}
        </div>
      )}
      {chosen.length > 1 && (
        <div className="segmented">
          <button className={all ? 'seg' : 'seg active'} onClick={() => onChange({ charactersAll: false })} title="고른 캐릭터 중 한 명이라도 나온 이미지">
            한 명이라도
          </button>
          <button className={all ? 'seg active' : 'seg'} onClick={() => onChange({ charactersAll: true })} title="고른 캐릭터가 모두 함께 나온 이미지">
            모두 함께
          </button>
        </div>
      )}
      <input
        className="search"
        placeholder="캐릭터·폴더 이름 찾기"
        aria-label="캐릭터 찾기"
        title={"캐릭터 찾기\n이름이나 폴더 이름으로 목록을 줄입니다. 하나만 남으면 Enter로 켜고 끌 수 있습니다"}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && q && shown.length === 1) set(shown, !on.has(shown[0]!))
          if (e.key === 'Escape') setText('')
        }}
      />
      <div {...help('find.character')} className="tree char-filter-list">
        {nodes.length === 0 ? <span className="muted">{q ? '찾는 이름이 없습니다.' : '캐릭터가 없습니다.'}</span> : <ul className="tree-root">{nodes.map(row)}</ul>}
      </div>
    </div>
  )
}
