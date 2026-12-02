import { useEffect, useRef } from 'react'
import { ChevronLeft, ChevronRight, Star, Trash2, X } from 'lucide-react'
import { isShortcut, keysTaken, useShortcutText } from '../shortcuts'

/** How long a second delete is ignored when the list does not change (e.g. the delete failed). */
const TRASH_WAIT_MS = 2000

interface Props {
  index: number
  count: number
  onIndex: (i: number) => void
  onClose: () => void
  favorite: boolean
  onFavorite: () => void
  /** Moves the picture to the trash; the caller offers the undo. */
  onTrash: () => void
}

/**
 * Buttons and keys of a full-window viewer: previous and next, favorite, and moving the picture to
 * the trash (it can be undone). Esc closes.
 */
export function LightboxNav(props: Props): React.JSX.Element {
  const { index, count, onIndex, onClose, favorite, onFavorite } = props
  const keys = useShortcutText()
  const mark = useRef<HTMLButtonElement>(null)
  const latest = useRef(props)
  latest.current = props
  // The list follows a delete a moment later. Until then the same picture must not be deleted again.
  const trashedAt = useRef(0)
  useEffect(() => {
    trashedAt.current = 0
  }, [count])
  const trash = (): void => {
    if (Date.now() - trashedAt.current < TRASH_WAIT_MS) return
    trashedAt.current = Date.now()
    latest.current.onTrash()
  }

  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      const p = latest.current
      // Pages stay mounted behind other tabs: a viewer that is not on screen must not react.
      if (!mark.current?.getClientRects().length) return
      // Neither while typing, nor while a menu or dialog is open over the picture.
      if (keysTaken(e)) return
      if (e.key === 'Escape') p.onClose()
      else if (isShortcut(e, 'viewer.next')) p.onIndex(Math.min(p.count - 1, p.index + 1))
      else if (isShortcut(e, 'viewer.prev')) p.onIndex(Math.max(0, p.index - 1))
      // Holding the key down must not run through the pictures.
      else if (e.repeat) return
      else if (isShortcut(e, 'viewer.favorite')) p.onFavorite()
      else if (isShortcut(e, 'viewer.trash')) trash()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
    // `trash` only uses refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // After a delete: stay in place, step back from the end, or close when nothing is left.
  useEffect(() => {
    if (count === 0) onClose()
    else if (index >= count) onIndex(count - 1)
  }, [index, count, onIndex, onClose])

  const act = (fn: () => void) => (e: React.MouseEvent): void => {
    e.stopPropagation()
    fn()
  }
  return (
    <>
      <button ref={mark} className="lightbox-btn close" onClick={act(onClose)} title="닫기 (Esc)" aria-label="닫기">
        <X size={22} />
      </button>
      <button className="lightbox-btn trash" onClick={act(trash)} title={`${keys.title('휴지통으로', 'viewer.trash')} · 되돌릴 수 있음`} aria-label="휴지통으로">
        <Trash2 size={19} />
      </button>
      <button className={favorite ? 'lightbox-btn fav on' : 'lightbox-btn fav'} onClick={act(onFavorite)} title={keys.title(favorite ? '즐겨찾기 해제' : '즐겨찾기', 'viewer.favorite')} aria-label="즐겨찾기" aria-pressed={favorite}>
        <Star size={20} fill={favorite ? 'currentColor' : 'none'} />
      </button>
      {index > 0 && (
        <button className="lightbox-btn prev" onClick={act(() => onIndex(index - 1))} title={keys.title('이전', 'viewer.prev')} aria-label="이전">
          <ChevronLeft size={28} />
        </button>
      )}
      {index < count - 1 && (
        <button className="lightbox-btn next" onClick={act(() => onIndex(index + 1))} title={keys.title('다음', 'viewer.next')} aria-label="다음">
          <ChevronRight size={28} />
        </button>
      )}
    </>
  )
}
