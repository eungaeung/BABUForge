import { help } from '../../help/content'
import { useState } from 'react'
import { ChevronDown, ChevronUp, GripVertical } from 'lucide-react'
import { DEFAULT_IMAGE_MENU, IMAGE_MENU_LABEL, IMAGE_MENU_ONLY, isSeparator, type ImageMenuEntry } from '@shared/image-menu'
import type { AppSettings } from '@shared/settings'
import { IMAGE_MENU_ICON } from '../../components/ImageMenu'

const DRAG = 'application/x-babu-menu-entry'

/** Settings › 우클릭 메뉴: which entries the image menu shows, and in what order. */
export function ImageMenuSection({ settings, onSettings }: { settings: AppSettings; onSettings: (p: Partial<AppSettings>) => void }): React.JSX.Element {
  const list = settings.imageMenu
  /** The entry the dragged one would go in front of (the list's length = the end). */
  const [drop, setDrop] = useState<number | null>(null)
  const save = (imageMenu: ImageMenuEntry[]): void => onSettings({ imageMenu })
  const move = (from: number, to: number): void => {
    const next = [...list]
    const [entry] = next.splice(from, 1)
    if (!entry) return
    next.splice(to > from ? to - 1 : to, 0, entry)
    save(next)
  }
  const over = (e: React.DragEvent, i: number): number => {
    const r = e.currentTarget.getBoundingClientRect()
    return e.clientY < r.top + r.height / 2 ? i : i + 1
  }

  return (
    <section className="card" id="set-menu">
      <h2>우클릭 메뉴</h2>
      <p className="muted">이미지를 우클릭하면 나오는 메뉴입니다. 끌어서 순서를 바꾸고, 체크를 끄면 메뉴에서 숨깁니다.</p>
      <div className="menu-order" onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDrop(null)}>
        {list.map((entry, i) => {
          const sep = isSeparator(entry.id)
          const Icon = isSeparator(entry.id) ? null : IMAGE_MENU_ICON[entry.id]
          const label = isSeparator(entry.id) ? '구분선' : IMAGE_MENU_LABEL[entry.id]
          const only = isSeparator(entry.id) ? undefined : IMAGE_MENU_ONLY[entry.id]
          return (
            <div {...help('set.menuItem')}
              key={entry.id}
              className={`menu-order-row${sep ? ' sep' : ''}${entry.on ? '' : ' off'}${drop === i ? ' drop-before' : ''}${drop === list.length && i === list.length - 1 ? ' drop-after' : ''}`}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(DRAG, String(i))
                e.dataTransfer.effectAllowed = 'move'
              }}
              onDragEnd={() => setDrop(null)}
              onDragOver={(e) => {
                if (!e.dataTransfer.types.includes(DRAG)) return
                e.preventDefault()
                setDrop(over(e, i))
              }}
              onDrop={(e) => {
                const from = Number(e.dataTransfer.getData(DRAG))
                setDrop(null)
                if (!e.dataTransfer.types.includes(DRAG)) return
                e.preventDefault()
                move(from, over(e, i))
              }}
            >
              <GripVertical size={14} className="muted" aria-hidden />
              <label className="check">
                <input type="checkbox" checked={entry.on} onChange={(e) => save(list.map((x) => (x.id === entry.id ? { ...x, on: e.target.checked } : x)))} />
                {Icon && <Icon size={15} aria-hidden />}
                <span>{label}</span>
              </label>
              {only && <small className="muted">{only}</small>}
              <span className="spacer" />
              <button className="icon" onClick={() => move(i, i - 1)} disabled={i === 0} title="위로" aria-label={`${label} 위로`}>
                <ChevronUp size={15} />
              </button>
              <button className="icon" onClick={() => move(i, i + 2)} disabled={i === list.length - 1} title="아래로" aria-label={`${label} 아래로`}>
                <ChevronDown size={15} />
              </button>
            </div>
          )
        })}
      </div>
      <div className="row">
        <button {...help('set.menuReset')} className="ghost" onClick={() => save(DEFAULT_IMAGE_MENU)}>
          처음 순서로
        </button>
        <small className="muted">구분선은 위아래에 보이는 항목이 있을 때만 나옵니다.</small>
      </div>
    </section>
  )
}
