import { help } from '../../help/content'
import { useEffect, useRef, useState } from 'react'
import type { TreeItem } from '@shared/tree'
import type { Workspace } from '@shared/workspace'
import { encodingKey, MAX_VIBES, VIBE_ENCODE_COST, vibesAllowed, type VibeItem } from '@shared/vibes'
import { api, droppedImage, isImageDrag, onCoreEvent, vibeThumbUrl } from '../../api'
import { TreeView } from '../../components/tree/TreeView'
import { useTree } from '../../components/tree/useTree'
import { useLocal } from '../../hooks/useLocal'
import { pickImageFile } from './RefParts'
import { showError } from '../../components/notices'

interface PanelProps {
  ws: Workspace
  update: (fn: (ws: Workspace) => Workspace) => void
  wide: boolean
}

/** Strength / information sliders for one vibe, and whether it is already encoded for the model. */
function VibeEditor({ id, model }: { id: number; model: string }): React.JSX.Element | null {
  const [item, setItem] = useState<VibeItem | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    const load = (): void => void api.vibe(id).then(setItem, () => setItem(null))
    load()
    return onCoreEvent((e) => {
      if (e.type === 'tree' && e.kind === 'vibe') load()
    })
  }, [id])
  if (!item) return null
  const save = (patch: Partial<Pick<VibeItem, 'strength' | 'infoExtracted'>>): void => {
    setItem({ ...item, ...patch })
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => void api.updateVibe(id, patch), 300)
  }
  const encoded = item.encoded.includes(encodingKey(model, item.infoExtracted))
  return (
    <div className="item-editor ref-editor">
      <img className="ref-preview" src={vibeThumbUrl(id, 512)} alt="" />
      <label {...help('vibe.strength')} className="field">
        <span>강도 {item.strength.toFixed(2)}</span>
        <input type="range" min={0} max={1} step={0.01} value={item.strength} onChange={(e) => save({ strength: Number(e.target.value) })} />
      </label>
      <label {...help('vibe.info')} className="field">
        <span>정보 추출 {item.infoExtracted.toFixed(2)}</span>
        <input type="range" min={0.01} max={1} step={0.01} value={item.infoExtracted} onChange={(e) => save({ infoExtracted: Number(e.target.value) })} />
      </label>
      <small className={encoded ? 'muted' : 'warn-text'}>
        {encoded
          ? '이 모델·정보 값으로 인코딩되어 있어 추가 비용이 없습니다.'
          : `처음 생성할 때 인코딩합니다 (${VIBE_ENCODE_COST} Anlas, 한 번만). 정보 값을 바꾸면 다시 인코딩합니다.`}
      </small>
    </div>
  )
}

/** Vibe transfer images (V4.5): folders, on/off, strength and information extracted. */
export function VibePanel({ ws, update, wide }: PanelProps): React.JSX.Element {
  const tree = useTree('vibe')
  const [selected, setSelected] = useLocal<{ id: number | null }>('babu.vibeSelected', { id: null })
  const [items, setItems] = useState<Map<number, VibeItem>>(new Map())
  const setError = showError
  const [dragOver, setDragOver] = useState(false)
  const model = ws.params.model
  const allowed = vibesAllowed(model)
  const on = new Set(ws.vibeIds)

  // Encoded markers for the list.
  useEffect(() => {
    const ids = tree.data.items.map((i) => i.id)
    if (!ids.length) return setItems(new Map())
    void api.vibes(ids).then((list) => setItems(new Map(list.map((v) => [v.id, v]))))
  }, [tree.data])

  const toggle = (id: number, value: boolean): void => {
    if (value && ws.vibeIds.length >= MAX_VIBES) return setError(`바이브는 ${MAX_VIBES}개까지 켤 수 있습니다`)
    update((w) => ({ ...w, vibeIds: value ? [...w.vibeIds.filter((x) => x !== id), id] : w.vibeIds.filter((x) => x !== id) }))
  }

  const addFiles = async (files: File[], folderId: number | null): Promise<number | null> => {
    let last: number | null = null
    for (const f of files) {
      try {
        last = (await api.createVibe(f, f.name.replace(/\.[^.]+$/, ''), folderId)).id
      } catch (e) {
        setError((e as Error).message)
      }
    }
    if (last !== null) setSelected({ id: last })
    return last
  }

  return (
    <div className={wide ? 'ext-split' : 'ext-stack'}>
      <div
        className={dragOver ? 'ext-list drag-over' : 'ext-list'}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('Files') && !isImageDrag(e)) return
          e.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={(e) => e.currentTarget === e.target && setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragOver(false)
          const img = droppedImage(e)
          if (img)
            api.vibeFromImage(img).then((v) => {
              setSelected({ id: v.id })
              toggle(v.id, true)
            }, (err: unknown) => setError((err as Error).message))
          else void addFiles([...e.dataTransfer.files], null)
        }}
      >
        <div className="row spread">
          <span className="badge">
            켜짐 {ws.vibeIds.length}/{MAX_VIBES}
          </span>
          <small className="muted">인코딩 {VIBE_ENCODE_COST} Anlas (한 번) · 5개째부터 장마다 2 Anlas</small>
        </div>
        {!allowed && <p className="warn-text">V5 모델은 바이브 트랜스퍼를 받지 않습니다. V4.5 모델에서만 보내집니다.</p>}
        {ws.referenceIds.length > 0 && ws.vibeIds.length > 0 && allowed && (
          <p className="warn-text">바이브와 레퍼런스는 함께 보낼 수 없습니다. 생성 전에 둘 중 하나를 끄세요.</p>
        )}
        <TreeView
          kind="vibe"
          data={tree.data}
          setData={tree.setData}
          itemLabel="바이브"
          selectedItemId={selected.id}
          onSelectItem={(i) => setSelected({ id: selected.id === i.id ? null : i.id })}
          renderItemDetail={wide ? undefined : (item) => <VibeEditor key={item.id} id={item.id} model={model} />}
          renderItemPrefix={(item: TreeItem) => {
            const v = items.get(item.id)
            const encoded = v ? v.encoded.includes(encodingKey(model, v.infoExtracted)) : false
            return (
              <>
                <label {...help('vibe.on')} className="switch" onClick={(e) => e.stopPropagation()}>
                  <input type="checkbox" checked={on.has(item.id)} onChange={(e) => toggle(item.id, e.target.checked)} />
                  <span />
                </label>
                <img className="ref-thumb" src={vibeThumbUrl(item.id, 96)} alt="" />
                {v && (
                  <small className={encoded ? 'vibe-mark done' : 'vibe-mark'} title={encoded ? '인코딩됨' : '아직 인코딩 안 됨 (첫 생성 때 2 Anlas)'}>
                    {encoded ? '●' : '○'} {v.strength.toFixed(2)}
                  </small>
                )}
              </>
            )
          }}
          onCreateItem={async (folderId) => {
            const f = await pickImageFile()
            return f ? addFiles([f], folderId) : null
          }}
          onRenameItem={async (item, name) => {
            await api.updateVibe(item.id, { name })
          }}
          onDeleteItem={async (item) => {
            await api.deleteVibe(item.id)
            toggle(item.id, false)
          }}
        />
        <small className="muted">이미지를 끌어다 놓거나, 이미지 우클릭 › 바이브로 추가로 넣을 수 있습니다.</small>
      </div>
      {wide && selected.id !== null && <VibeEditor key={selected.id} id={selected.id} model={model} />}
    </div>
  )
}
