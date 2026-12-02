import { help } from '../../help/content'
import { useEffect, useRef, useState } from 'react'
import { folderPath } from '@shared/tree'
import { api } from '../../api'
import { showError, toast } from '../../components/notices'
import { TreeView } from '../../components/tree/TreeView'
import { useTree } from '../../components/tree/useTree'

interface Props {
  presetId: number | null
  onPick: (id: number | null) => void
}

/** Breadcrumb of the open preset; clicking it opens the preset folder tree. */
export function PresetPicker({ presetId, onPick }: Props): React.JSX.Element {
  const tree = useTree('scene_preset')
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState('')
  const [syncing, setSyncing] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const item = tree.data.items.find((i) => i.id === presetId)
  const path = item ? folderPath(tree.data.folders, item.folderId) : []

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent): void => {
      // Context menus and dialogs render outside the box; they close on their own.
      const t = e.target as HTMLElement
      if (box.current?.contains(t) || t.closest('.context-menu, .modal-backdrop')) return
      setOpen(false)
    }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [open])

  return (
    <div className="preset-picker" ref={box}>
      <button {...help('scene.preset')} className="preset-crumb" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {item ? (
          <>
            {path.map((f) => (
              <span key={f.id} className="crumb-folder">
                {f.color && <span className={`color-bar c-${f.color}`} />}
                {f.name} ›
              </span>
            ))}
            <strong>{item.name}</strong>
          </>
        ) : (
          <span className="muted">프리셋을 고르세요</span>
        )}
        <span className="chevron open">›</span>
      </button>
      {open && (
        <div className="preset-pop">
          <input {...help('tree.search')} className="search" placeholder="프리셋 검색" value={filter} onChange={(e) => setFilter(e.target.value)} autoFocus />
          <TreeView
            kind="scene_preset"
            data={tree.data}
            setData={tree.setData}
            itemLabel="프리셋"
            filter={filter}
            selectedItemId={presetId}
            onSelectItem={(i) => {
              onPick(i.id)
              setOpen(false)
            }}
            onCreateItem={async (folderId) => {
              const p = await api.createPreset(folderId, '새 프리셋')
              onPick(p.id)
              return p.id
            }}
            onRenameItem={async (i, name) => {
              await api.renamePreset(i.id, name)
            }}
            onDeleteItem={async (i) => {
              await api.deletePreset(i.id)
              if (presetId === i.id) onPick(null)
            }}
          />
          <div className="row spread">
            <small className="muted">새 프리셋은 지금 메인 프롬프트와 파라미터를 복사해 시작합니다. 이미지 파일은 프리셋을 지워도 남습니다.</small>
            <button
              className="ghost"
              disabled={syncing}
              title="모든 프리셋의 저장 폴더에서 직접 넣거나 지우거나 옮긴 이미지를 반영합니다"
              onClick={() => {
                setSyncing(true)
                api
                  .syncAllPresets()
                  .then(
                    (r) => toast(r.message),
                    (e: unknown) => showError((e as Error).message)
                  )
                  .finally(() => setSyncing(false))
              }}
            >
              {syncing ? '동기화 중…' : '모든 프리셋 동기화'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
