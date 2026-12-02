import { help } from '../../help/content'
import { useEffect, useRef, useState } from 'react'
import type { TreeItem } from '@shared/tree'
import type { CharacterCard, Fragment } from '@shared/library-items'
import type { Workspace } from '@shared/workspace'
import { capsOf } from '@shared/nai/models'
import { fragmentLines } from '@shared/fragments'
import { api, characterThumbUrl, droppedImage, isImageDrag } from '../../api'
import { TreeView } from '../../components/tree/TreeView'
import { useTree } from '../../components/tree/useTree'
import { PromptEditor } from '../../components/PromptEditor'
import { useLocal } from '../../hooks/useLocal'
import { CharacterRefLinks, ReferencePanel } from './RefParts'
import { VibePanel } from './VibePanel'
import { PositionEditor } from '../../components/PositionEditor'
import { usePromptCount } from '../../components/TokenMeter'
import { isV5 } from '@shared/nai/models'
import { showError, toast } from '../../components/notices'

export type ExtKind = 'character' | 'fragment' | 'reference' | 'vibe'

export const EXT_LABEL: Record<ExtKind, string> = { character: '캐릭터', fragment: '조각', reference: '레퍼런스', vibe: '바이브' }

interface PanelProps {
  ws: Workspace
  update: (fn: (ws: Workspace) => Workspace) => void
  /** Wide "상세편집" layout over the preview area. */
  wide: boolean
}

interface FrameProps {
  kind: ExtKind
  wide: boolean
  onWide: () => void
  onClose: () => void
  extra?: React.ReactNode
  children: React.ReactNode
}

/** Header shared by the extension panels: title, 상세편집 toggle, close. */
export function ExtFrame({ kind, wide, onWide, onClose, extra, children }: FrameProps): React.JSX.Element {
  return (
    <div className={wide ? 'ext-frame wide' : 'ext-frame'}>
      <div className="ext-head">
        <strong>{EXT_LABEL[kind]}</strong>
        {extra}
        <span className="spacer" />
        <button {...help('ext.wide')} className="ghost" onClick={onWide} title={wide ? '옆 패널로' : '미리보기 자리에 넓게 열기'}>
          {wide ? '패널로 보기' : '상세편집'}
        </button>
        <button className="icon" onClick={onClose} aria-label="닫기">
          ×
        </button>
      </div>
      <div className="ext-body">{children}</div>
    </div>
  )
}

function useSelection(key: string): [number | null, (id: number | null) => void] {
  const [sel, setSel] = useLocal<Record<string, number | null>>('babu.extSelection', {})
  return [sel[key] ?? null, (id) => setSel((s) => ({ ...s, [key]: id }))]
}

export function CharacterPanel({ ws, update, wide }: PanelProps): React.JSX.Element {
  const tree = useTree('character')
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useSelection('character')
  const max = capsOf(ws.params.model).maxCharacters
  const on = new Set(ws.characterIds)
  // Tokens per character that is on (in send order).
  const { count } = usePromptCount(ws)
  const tokensOf = new Map(ws.characterIds.map((id, i) => [id, count?.characters[i]]))

  const toggle = (id: number, value: boolean): void =>
    update((w) => ({
      ...w,
      characterIds: value ? (w.characterIds.includes(id) ? w.characterIds : [...w.characterIds, id]) : w.characterIds.filter((x) => x !== id)
    }))

  return (
    <div className={wide ? 'ext-split' : 'ext-stack'}>
      <div className="ext-list">
        <div className="row">
          <span className={ws.characterIds.length > max ? 'badge warn' : 'badge'}>
            {ws.characterIds.length}/{max}
          </span>
          <input {...help('tree.search')} className="search" placeholder="이름 검색" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <button {...help('char.clear')} className="ghost" onClick={() => update((w) => ({ ...w, characterIds: [] }))} disabled={!ws.characterIds.length}>
            전체 해제
          </button>
        </div>
        <label {...help('char.coords')} className="check">
          <input type="checkbox" checked={ws.params.useCoords} onChange={(e) => update((w) => ({ ...w, params: { ...w.params, useCoords: e.target.checked } }))} />
          <span>캐릭터 위치 지정 (끄면 AI's Choice)</span>
        </label>
        {ws.params.useCoords && ws.characterIds.length > 0 && (
          <PositionEditor
            width={ws.params.width}
            height={ws.params.height}
            snap={!isV5(ws.params.model)}
            markers={ws.characterIds.map((id) => ({
              key: String(id),
              label: tree.data.items.find((i) => i.id === id)?.name ?? '',
              ...(ws.positions[String(id)] ? { center: ws.positions[String(id)] } : {})
            }))}
            onChange={(key, center) => update((w) => ({ ...w, positions: { ...w.positions, [key]: center } }))}
          />
        )}
        <TreeView
          kind="character"
          data={tree.data}
          setData={tree.setData}
          itemLabel="캐릭터"
          filter={filter}
          selectedItemId={selected}
          onSelectItem={(i) => setSelected(selected === i.id ? null : i.id)}
          renderItemDetail={wide ? undefined : (item) => <CharacterEditor key={item.id} id={item.id} thumb={item.thumb} wide={false} />}
          renderItemPrefix={(item: TreeItem) => (
            <>
              <label {...help('char.on')} className="switch" onClick={(e) => e.stopPropagation()} title={on.has(item.id) ? '켜짐' : '꺼짐'}>
                <input
                  type="checkbox"
                  checked={on.has(item.id)}
                  disabled={!on.has(item.id) && ws.characterIds.length >= max}
                  onChange={(e) => toggle(item.id, e.target.checked)}
                />
                <span />
              </label>
              {item.thumb && <img className="char-thumb" src={characterThumbUrl(item.id, item.thumb, 64)} alt="" draggable={false} />}
              {on.has(item.id) && tokensOf.get(item.id) !== undefined && (
                <small className="char-tokens" title="이 캐릭터 프롬프트의 토큰 수">
                  {tokensOf.get(item.id)}
                </small>
              )}
            </>
          )}
          onCreateItem={async (folderId) => {
            const c = await api.createCharacter({ folderId, name: '새 캐릭터', prompt: '', negativePrompt: '' })
            setSelected(c.id)
            return c.id
          }}
          onRenameItem={async (item, name) => {
            await api.updateCharacter(item.id, { name })
          }}
          onDeleteItem={async (item) => {
            await api.deleteCharacter(item.id)
            toggle(item.id, false)
            if (selected === item.id) setSelected(null)
          }}
        />
      </div>
      {wide && selected !== null && <CharacterEditor key={selected} id={selected} thumb={tree.data.items.find((i) => i.id === selected)?.thumb} wide />}
    </div>
  )
}

/** Saves 0.6 s after typing stops, and right away if the editor closes before that. */
function useAutosave<T>(value: T | null, save: (v: T) => Promise<unknown>): void {
  const pending = useRef<T | null>(null)
  const saveRef = useRef(save)
  saveRef.current = save
  useEffect(() => {
    if (value === null) return
    pending.current = value
    const t = setTimeout(() => {
      pending.current = null
      void saveRef.current(value)
    }, 600)
    return () => clearTimeout(t)
  }, [value])
  useEffect(
    () => () => {
      if (pending.current !== null) void saveRef.current(pending.current)
    },
    []
  )
}

/** The card's picture: drop an image (from the app or a file) or pick a file. */
function CharacterPicture({ id, thumb }: { id: number; thumb: string | undefined }): React.JSX.Element {
  const [over, setOver] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const run = (p: Promise<unknown>): void => void p.catch((e: unknown) => showError((e as Error).message))
  const accepts = (e: React.DragEvent): boolean => isImageDrag(e) || e.dataTransfer.types.includes('Files')
  return (
    <div
      className={over ? 'char-picture over' : 'char-picture'}
      title="대표 이미지: 이미지를 끌어다 놓거나 눌러서 파일을 고릅니다"
      onClick={() => file.current?.click()}
      onDragOver={(e) => {
        if (!accepts(e)) return
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        const d = droppedImage(e)
        if (d) return run(api.setCharacterImage(id, d.imageId !== undefined ? { imageId: d.imageId } : { path: d.path! }))
        const f = e.dataTransfer.files[0]
        if (f && f.type.startsWith('image/')) run(api.setCharacterImage(id, f))
      }}
    >
      {thumb ? <img src={characterThumbUrl(id, thumb, 192)} alt="" draggable={false} /> : <span>대표 이미지</span>}
      {thumb && (
        <button
          className="char-picture-clear"
          aria-label="대표 이미지 빼기"
          title="대표 이미지 빼기"
          onClick={(e) => {
            e.stopPropagation()
            run(api.clearCharacterImage(id))
          }}
        >
          ×
        </button>
      )}
      <input
        ref={file}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        hidden
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) run(api.setCharacterImage(id, f))
          e.target.value = ''
        }}
      />
    </div>
  )
}

function CharacterEditor({ id, wide, thumb }: { id: number; wide: boolean; thumb?: string | undefined }): React.JSX.Element | null {
  const [card, setCard] = useState<CharacterCard | null>(null)
  const [dirty, setDirty] = useState<CharacterCard | null>(null)
  const setError = showError
  useEffect(() => {
    setCard(null)
    setDirty(null)
    api.character(id).then(setCard, () => setCard(null))
  }, [id])
  useAutosave(dirty, (c) =>
    api.updateCharacter(c.id, { name: c.name, prompt: c.prompt, negativePrompt: c.negativePrompt }).then(
      () => setError(null),
      (e: unknown) => setError((e as Error).message)
    )
  )
  if (!card) return null
  const cur = dirty ?? card
  const set = (patch: Partial<CharacterCard>): void => setDirty({ ...cur, ...patch })
  return (
    <div className="item-editor">
      <div className="char-head">
        <CharacterPicture id={id} thumb={thumb} />
        <input {...help('char.name')} value={cur.name} onChange={(e) => set({ name: e.target.value })} aria-label="캐릭터 이름" />
      </div>
      <PromptEditor value={cur.prompt} onChange={(prompt) => set({ prompt })} rows={wide ? 10 : 4} placeholder="캐릭터 프롬프트" ariaLabel="캐릭터 프롬프트" />
      <PromptEditor
        value={cur.negativePrompt}
        onChange={(negativePrompt) => set({ negativePrompt })}
        rows={wide ? 4 : 2}
        placeholder="캐릭터 네거티브"
        ariaLabel="캐릭터 네거티브"
      />
      <CharacterRefLinks characterId={id} />
    </div>
  )
}

export function FragmentPanel({ wide }: PanelProps): React.JSX.Element {
  const tree = useTree('fragment')
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useSelection('fragment')
  return (
    <div className={wide ? 'ext-split' : 'ext-stack'}>
      <div className="ext-list">
        <input {...help('tree.search')} className="search" placeholder="이름 검색" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <TreeView
          kind="fragment"
          data={tree.data}
          setData={tree.setData}
          itemLabel="조각"
          filter={filter}
          selectedItemId={selected}
          onSelectItem={(i) => setSelected(selected === i.id ? null : i.id)}
          renderItemDetail={wide ? undefined : (item) => <FragmentEditor key={item.id} id={item.id} wide={false} />}
          renderItemSuffix={(item) =>
            item.lines !== undefined && item.lines > 1 ? (
              <small className="frag-lines" title={`${item.lines}줄 중 하나를 고릅니다`}>
                {item.lines}줄
              </small>
            ) : null
          }
          onCreateItem={async (folderId) => {
            const taken = new Set(tree.data.items.map((i) => i.name.toLowerCase()))
            let name = '새 조각'
            for (let n = 2; taken.has(name.toLowerCase()); n++) name = `새 조각 ${n}`
            const f = await api.createFragment({ folderId, name, content: '' })
            setSelected(f.id)
            return f.id
          }}
          onRenameItem={async (item, name) => {
            await api.updateFragment(item.id, { name })
          }}
          onDeleteItem={async (item) => {
            await api.deleteFragment(item.id)
            if (selected === item.id) setSelected(null)
          }}
        />
      </div>
      {wide && selected !== null && <FragmentEditor key={selected} id={selected} wide />}
    </div>
  )
}

function FragmentEditor({ id, wide }: { id: number; wide: boolean }): React.JSX.Element | null {
  const [frag, setFrag] = useState<Fragment | null>(null)
  const [dirty, setDirty] = useState<Fragment | null>(null)
  const setError = showError
  useEffect(() => {
    setFrag(null)
    setDirty(null)
    api.fragment(id).then(setFrag, () => setFrag(null))
  }, [id])
  useAutosave(dirty, (f) =>
    api.updateFragment(f.id, { name: f.name, content: f.content }).then(
      () => setError(null),
      (e: unknown) => setError((e as Error).message)
    )
  )
  if (!frag) return null
  const cur = dirty ?? frag
  const lines = fragmentLines(cur.content).length
  return (
    <div className="item-editor">
      <div className="row">
        <span className="pe-fragment">&lt;</span>
        <input {...help('frag.name')} value={cur.name} onChange={(e) => setDirty({ ...cur, name: e.target.value })} aria-label="조각 이름" />
        <span className="pe-fragment">&gt;</span>
      </div>
      <PromptEditor
        value={cur.content}
        onChange={(content) => setDirty({ ...cur, content })}
        rows={wide ? 16 : 6}
        placeholder={'한 줄에 하나씩. 여러 줄이면 무작위로 하나를 고릅니다.\n# 으로 시작하는 줄은 주석'}
        ariaLabel="조각 내용"
      />
      <div className="row spread">
        <small className="muted">
          {lines <= 1 ? '고정 치환' : `${lines}줄 중 무작위`} · 순차 선택은 &lt;*{cur.name}&gt;
        </small>
        <button {...help('frag.reset')}
          className="ghost"
          onClick={() =>
            void api.resetFragment(cur.id).then(() => {
              toast('순차 선택을 첫 줄부터 다시 시작합니다.')
            })
          }
        >
          순차 리셋
        </button>
      </div>
    </div>
  )
}

/** Picks the panel for `kind` inside its frame. */
export function ExtPanel(props: {
  kind: ExtKind
  ws: Workspace
  update: (fn: (ws: Workspace) => Workspace) => void
  wide: boolean
  onWide: () => void
  onClose: () => void
}): React.JSX.Element {
  const inner = { ws: props.ws, update: props.update, wide: props.wide }
  return (
    <ExtFrame kind={props.kind} wide={props.wide} onWide={props.onWide} onClose={props.onClose}>
      {props.kind === 'character' && <CharacterPanel {...inner} />}
      {props.kind === 'fragment' && <FragmentPanel {...inner} />}
      {props.kind === 'reference' && <ReferencePanel {...inner} />}
      {props.kind === 'vibe' && <VibePanel {...inner} />}
    </ExtFrame>
  )
}
