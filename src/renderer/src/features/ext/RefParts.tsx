import { help } from '../../help/content'
import { useEffect, useRef, useState } from 'react'
import type { TreeItem } from '@shared/tree'
import type { Workspace } from '@shared/workspace'
import { isV5 } from '@shared/nai/models'
import {
  BASE_TYPE_LABEL,
  baseType,
  maxStrength,
  REF_COST,
  sameOutfit,
  typeForModel,
  withBase,
  withSameOutfit,
  type ReferenceItem,
  type RefSettings
} from '@shared/references'
import { api, droppedImage, isImageDrag, onCoreEvent, refThumbUrl } from '../../api'
import { TreeView } from '../../components/tree/TreeView'
import { useTree } from '../../components/tree/useTree'
import { useLocal } from '../../hooks/useLocal'
import { showError } from '../../components/notices'

/** Type, "prefer same outfit", strength and fidelity, limited to what the model supports. */
export function RefSettingsEditor({ settings, model, onChange }: { settings: RefSettings; model: string; onChange: (s: RefSettings) => void }): React.JSX.Element {
  const v5 = isV5(model)
  const max = maxStrength(model)
  const same = sameOutfit(settings.type)
  const skipped = typeForModel(settings.type, model) === null
  const bases = (v5 ? ['character&style', 'character', 'style', 'costume'] : ['character&style', 'character', 'style']) as (keyof typeof BASE_TYPE_LABEL)[]
  return (
    <div className="ref-settings">
      <label {...help('ref.type')} className="field">
        <span>종류</span>
        <select value={baseType(settings.type)} onChange={(e) => onChange({ ...settings, type: withBase(settings.type, e.target.value as keyof typeof BASE_TYPE_LABEL) })}>
          {bases.map((b) => (
            <option key={b} value={b}>
              {BASE_TYPE_LABEL[b]}
            </option>
          ))}
          {!v5 && baseType(settings.type) === 'costume' && <option value="costume">의상 (V5 전용)</option>}
        </select>
      </label>
      {skipped && <small className="error-text">이 모델은 의상 레퍼런스를 받지 않아 보내지 않습니다.</small>}
      {v5 && same !== null && (
        <label {...help('ref.outfit')} className="check">
          <input type="checkbox" checked={same} onChange={(e) => onChange({ ...settings, type: withSameOutfit(settings.type, e.target.checked) })} />
          <span>같은 의상 선호</span>
        </label>
      )}
      <label {...help('ref.strength')} className="field">
        <span>
          강도 {Math.min(settings.strength, max).toFixed(2)}
          {settings.strength > max && <small className="muted"> (이 모델 최대 {max})</small>}
        </span>
        <input type="range" min={0} max={max} step={0.05} value={Math.min(settings.strength, max)} onChange={(e) => onChange({ ...settings, strength: Number(e.target.value) })} />
      </label>
      {!v5 && (
        <label {...help('ref.fidelity')} className="field">
          <span>충실도 {settings.fidelity.toFixed(2)}</span>
          <input type="range" min={0} max={1} step={0.05} value={settings.fidelity} onChange={(e) => onChange({ ...settings, fidelity: Number(e.target.value) })} />
        </label>
      )}
    </div>
  )
}

/** Picks an image file; resolves null if the user cancels. */
export function pickImageFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/png,image/webp,image/jpeg'
    input.onchange = () => resolve(input.files?.[0] ?? null)
    input.oncancel = () => resolve(null)
    input.click()
  })
}

function RefEditor({ id, model }: { id: number; model: string }): React.JSX.Element | null {
  const [item, setItem] = useState<ReferenceItem | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    api.ref(id).then(setItem, () => setItem(null))
  }, [id])
  if (!item) return null
  const save = (settings: RefSettings): void => {
    setItem({ ...item, settings })
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => void api.updateRef(id, { settings }), 300)
  }
  return (
    <div className="item-editor ref-editor">
      <img className="ref-preview" src={refThumbUrl(id, 512)} alt="" />
      <RefSettingsEditor settings={item.settings} model={model} onChange={save} />
    </div>
  )
}

/** References linked to characters that are on (read-only list for "엮인 레퍼런스까지 보기"). */
function LinkedRefs({ ws }: { ws: Workspace }): React.JSX.Element {
  const [rows, setRows] = useState<{ ref: ReferenceItem; character: string }[]>([])
  useEffect(() => {
    const load = async (): Promise<void> => {
      const links = (await api.refLinks()).filter((l) => ws.characterIds.includes(l.characterId))
      const refs = await api.refs([...new Set(links.map((l) => l.refId))])
      const chars = await api.characters([...new Set(links.map((l) => l.characterId))])
      setRows(
        links.flatMap((l) => {
          const ref = refs.find((r) => r.id === l.refId)
          const c = chars.find((x) => x.id === l.characterId)
          return ref && c ? [{ ref, character: c.name }] : []
        })
      )
    }
    void load()
    return onCoreEvent((e) => {
      if (e.type === 'tree' && (e.kind === 'reference' || e.kind === 'character')) void load()
    })
  }, [ws.characterIds])
  if (!rows.length) return <small className="muted">켠 캐릭터에 엮인 레퍼런스가 없습니다.</small>
  return (
    <div className="linked-list">
      {rows.map(({ ref, character }) => (
        <div key={`${character}-${ref.id}`} className="linked-row">
          <img src={refThumbUrl(ref.id, 96)} alt="" />
          <span className="name">{ref.name}</span>
          <span className="badge">{character}</span>
        </div>
      ))}
      <small className="muted">캐릭터가 켜져 있는 동안 함께 보내집니다.</small>
    </div>
  )
}

interface PanelProps {
  ws: Workspace
  update: (fn: (ws: Workspace) => Workspace) => void
  wide: boolean
}

/** Reference library: folder tree, on/off for this prompt, per-reference settings. */
export function ReferencePanel({ ws, update, wide }: PanelProps): React.JSX.Element {
  const tree = useTree('reference')
  const [showLinked, setShowLinked] = useLocal<{ on: boolean }>('babu.refShowLinked', { on: false })
  const [selected, setSelected] = useLocal<{ id: number | null }>('babu.refSelected', { id: null })
  const setError = showError
  const [dragOver, setDragOver] = useState(false)
  const on = new Set(ws.referenceIds)
  const model = ws.params.model
  const toggle = (id: number, value: boolean): void =>
    update((w) => ({ ...w, referenceIds: value ? [...w.referenceIds.filter((x) => x !== id), id] : w.referenceIds.filter((x) => x !== id) }))

  const addFiles = async (files: File[], folderId: number | null): Promise<number | null> => {
    let last: number | null = null
    for (const f of files) {
      try {
        const item = await api.createRef(f, f.name.replace(/\.[^.]+$/, ''), folderId)
        last = item.id
      } catch (e) {
        setError((e as Error).message)
      }
    }
    if (last !== null) setSelected({ id: last })
    return last
  }

  const refCount = ws.referenceIds.length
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
            api.refFromImage(img).then((r) => {
              setSelected({ id: r.id })
              toggle(r.id, true)
            }, (err: unknown) => setError((err as Error).message))
          else void addFiles([...e.dataTransfer.files], null)
        }}
      >
        <div className="row spread">
          <span className="badge">켜짐 {refCount}</span>
          <small className="muted">레퍼런스 1개당 장마다 {REF_COST} Anlas</small>
        </div>
        <label {...help('ref.showLinked')} className="check">
          <input type="checkbox" checked={showLinked.on} onChange={(e) => setShowLinked({ on: e.target.checked })} />
          <span>캐릭터에 엮인 레퍼런스까지 보기</span>
        </label>
        {showLinked.on && <LinkedRefs ws={ws} />}
        <TreeView
          kind="reference"
          data={tree.data}
          setData={tree.setData}
          itemLabel="레퍼런스"
          selectedItemId={selected.id}
          onSelectItem={(i) => setSelected({ id: selected.id === i.id ? null : i.id })}
          renderItemDetail={wide ? undefined : (item) => <RefEditor key={item.id} id={item.id} model={model} />}
          renderItemPrefix={(item: TreeItem) => (
            <>
              <label {...help('ref.on')} className="switch" onClick={(e) => e.stopPropagation()}>
                <input type="checkbox" checked={on.has(item.id)} onChange={(e) => toggle(item.id, e.target.checked)} />
                <span />
              </label>
              <img className="ref-thumb" src={refThumbUrl(item.id, 96)} alt="" />
            </>
          )}
          onCreateItem={async (folderId) => {
            const f = await pickImageFile()
            return f ? addFiles([f], folderId) : null
          }}
          onRenameItem={async (item, name) => {
            await api.updateRef(item.id, { name })
          }}
          onDeleteItem={async (item) => {
            await api.deleteRef(item.id)
            toggle(item.id, false)
          }}
        />
        <small className="muted">이미지를 여기에 끌어다 놓거나, 이미지 우클릭 › 레퍼런스 추가로도 넣을 수 있습니다.</small>
      </div>
      {wide && selected.id !== null && <RefEditor key={selected.id} id={selected.id} model={model} />}
    </div>
  )
}

/** "연결된 레퍼런스" on a character card: references sent whenever the character is on. */
export function CharacterRefLinks({ characterId }: { characterId: number }): React.JSX.Element {
  const [linked, setLinked] = useState<number[]>([])
  const [items, setItems] = useState<ReferenceItem[]>([])
  const tree = useTree('reference')
  useEffect(() => {
    void api.characterRefs(characterId).then(setLinked)
  }, [characterId])
  useEffect(() => {
    void api.refs(linked).then(setItems)
  }, [linked])
  const set = (ids: number[]): void => {
    setLinked(ids)
    void api.setCharacterRefs(characterId, ids)
  }
  const available = tree.data.items.filter((i) => !linked.includes(i.id))
  return (
    <div className="linked-refs">
      <span className="muted">연결된 레퍼런스 (이 캐릭터를 켜면 함께 보냄)</span>
      <div className="linked-list">
        {items.map((r) => (
          <div key={r.id} className="linked-row">
            <img src={refThumbUrl(r.id, 96)} alt="" />
            <span className="name">{r.name}</span>
            <button {...help('char.refUnlink')} className="icon" onClick={() => set(linked.filter((x) => x !== r.id))} aria-label="연결 끊기">
              ×
            </button>
          </div>
        ))}
      </div>
      <select {...help('char.refLink')}
        value=""
        onChange={(e) => {
          const id = Number(e.target.value)
          if (id) set([...linked, id])
        }}
        disabled={!available.length}
      >
        <option value="">{available.length ? '+ 레퍼런스 연결…' : '연결할 레퍼런스가 없습니다 (레퍼런스 탭에서 추가)'}</option>
        {available.map((i) => (
          <option key={i.id} value={i.id}>
            {i.name}
          </option>
        ))}
      </select>
    </div>
  )
}
