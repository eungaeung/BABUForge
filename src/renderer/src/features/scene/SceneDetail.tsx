import { help, type HelpId } from '../../help/content'
import { useEffect, useRef, useState } from 'react'
import type { ImageRecord } from '@shared/api'
import type { OwnCharacter, Scene, SceneCard } from '@shared/scenes'
import type { Workspace } from '@shared/workspace'
import { ResolutionPicker } from '../../components/ResolutionPicker'
import { api, appFileThumbUrl, dragImage, onCoreEvent, sendToEditor, thumbUrl, thumbWidth } from '../../api'
import { pickImageFile, RefSettingsEditor } from '../ext/RefParts'
import { BASE_TYPE_LABEL, baseType, DEFAULT_REF_SETTINGS, REF_COST, type RefSend } from '@shared/references'
import { PromptEditor } from '../../components/PromptEditor'
import { FinalPrompt, TokenMeter, usePromptCount } from '../../components/TokenMeter'
import { PositionEditor } from '../../components/PositionEditor'
import { isV5 } from '@shared/nai/models'
import { Lightbox } from '../../components/Lightbox'
import { trashToast } from '../../components/notices'

interface Props {
  /** Text of the back / close button. */
  backLabel?: string
  scene: SceneCard
  presetWs: Workspace
  onBack: () => void
  onImageMenu: (img: ImageRecord, e: React.MouseEvent) => void
  onError: (message: string) => void
  onNotice: (message: string) => void
  columns: number
  onColumns: (n: number) => void
  /** Width of the prompt/settings column in pixels; the image column takes the rest. */
  formWidth: number
  onFormWidth: (px: number) => void
}

/** Two clicks to confirm; used for deletes. */
function QuickConfirm(props: { label: string; armed?: string; className?: string; disabled?: boolean; helpId: HelpId; onConfirm: () => void }): React.JSX.Element {
  const [armed, setArmed] = useState(false)
  return (
    <button
      {...help(props.helpId)}
      className={`${props.className ?? 'ghost'} ${armed ? 'armed' : 'danger-text'}`}
      disabled={props.disabled}
      onClick={(e) => {
        e.stopPropagation()
        if (armed) {
          setArmed(false)
          props.onConfirm()
        } else setArmed(true)
      }}
      onBlur={() => setArmed(false)}
    >
      {armed ? (props.armed ?? '한 번 더 누르면 삭제') : props.label}
    </button>
  )
}

/** References kept inside this scene for one scene-only character (not in the reference library). */
function SceneCharRefs(props: { refs: RefSend[]; model: string; onChange: (refs: RefSend[]) => void; onError: (m: string) => void }): React.JSX.Element {
  const [open, setOpen] = useState<number | null>(null)
  const add = async (): Promise<void> => {
    const f = await pickImageFile()
    if (!f) return
    try {
      const { imagePath } = await api.sceneRefImage(f, f.name)
      props.onChange([...props.refs, { imagePath, settings: DEFAULT_REF_SETTINGS }])
    } catch (e) {
      props.onError((e as Error).message)
    }
  }
  return (
    <div className="linked-refs">
      <div className="row spread">
        <span className="muted">레퍼런스 (이 씬 안에서만 관리 · 1개당 장마다 {REF_COST} Anlas)</span>
        <button {...help('detail.addRef')} className="ghost small-btn" onClick={() => void add()}>
          + 추가
        </button>
      </div>
      <div className="linked-list">
        {props.refs.map((r, i) => (
          <div key={r.imagePath} className="scene-ref">
            <div className="linked-row" onClick={() => setOpen(open === i ? null : i)}>
              <img src={appFileThumbUrl(r.imagePath, 96)} alt="" />
              <span className="name">{BASE_TYPE_LABEL[baseType(r.settings.type)]} · {r.settings.strength.toFixed(2)}</span>
              <button {...help('detail.removeRef')}
                className="icon"
                onClick={(e) => {
                  e.stopPropagation()
                  props.onChange(props.refs.filter((_, j) => j !== i))
                }}
                aria-label="레퍼런스 빼기"
              >
                ×
              </button>
            </div>
            {open === i && (
              <RefSettingsEditor
                settings={r.settings}
                model={props.model}
                onChange={(settings) => props.onChange(props.refs.map((x, j) => (j === i ? { ...x, settings } : x)))}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

type Draft = Pick<Scene, 'name' | 'prompt' | 'negativePrompt' | 'width' | 'height' | 'ownCharactersOn' | 'ownCharacters'>

const draftOf = (s: Scene): Draft => ({
  name: s.name,
  prompt: s.prompt,
  negativePrompt: s.negativePrompt,
  width: s.width,
  height: s.height,
  ownCharactersOn: s.ownCharactersOn,
  ownCharacters: s.ownCharacters
})

/** One scene: its prompt, size, scene-only characters, reservation and images. */
export function SceneDetail({ scene, presetWs, onBack, onImageMenu, onError, onNotice, columns, onColumns, formWidth, onFormWidth, backLabel = '‹ 씬 목록' }: Props): React.JSX.Element {
  const [draft, setDraft] = useState<Draft>(() => draftOf(scene))
  const [images, setImages] = useState<ImageRecord[]>([])
  const [favOnly, setFavOnly] = useState(false)
  const [viewer, setViewer] = useState<number | null>(null)
  const dirty = useRef(false)

  // Save 0.6 s after the last edit; flush when leaving the scene.
  useEffect(() => {
    if (!dirty.current) return
    const t = setTimeout(() => {
      dirty.current = false
      api.updateScene(scene.id, draft).catch((e: unknown) => onError((e as Error).message))
    }, 600)
    return () => clearTimeout(t)
  }, [draft, scene.id, onError])
  useEffect(
    () => () => {
      if (dirty.current) void api.updateScene(scene.id, draftRef.current)
    },
    [scene.id]
  )
  const draftRef = useRef(draft)
  draftRef.current = draft

  const set = (patch: Partial<Draft>): void => {
    dirty.current = true
    setDraft((d) => ({ ...d, ...patch }))
  }

  useEffect(() => {
    const load = (): void => void api.sceneImages(scene.id, favOnly).then(setImages)
    load()
    return onCoreEvent((e) => {
      if ((e.type === 'image' && e.image.sceneId === scene.id) || e.type === 'imageRemoved' || e.type === 'imageUpdated' || e.type === 'imagesChanged' || e.type === 'scenes') load()
    })
  }, [scene.id, favOnly])

  const setChar = (i: number, patch: Partial<OwnCharacter>): void =>
    set({ ownCharacters: draft.ownCharacters.map((c, j) => (j === i ? { ...c, ...patch } : c)) })

  const importPresetCharacters = async (): Promise<void> => {
    const cards = await api.characters(presetWs.characterIds)
    set({
      ownCharactersOn: true,
      ownCharacters: [...draft.ownCharacters, ...cards.map((c) => ({ name: c.name, prompt: c.prompt, negativePrompt: c.negativePrompt, enabled: true, refs: [] }))]
    })
  }

  const sceneInput = { prompt: draft.prompt, negativePrompt: draft.negativePrompt, ownCharactersOn: draft.ownCharactersOn, ownCharacters: draft.ownCharacters }
  // Token count per scene-only character card (sent ones only, in order).
  const { count: tokenCount } = usePromptCount(presetWs, sceneInput)
  const sentOwn = draft.ownCharacters.map((c, i) => ({ c, i })).filter(({ c }) => draft.ownCharactersOn && c.enabled && c.prompt.trim())
  const ownTokens = new Map(sentOwn.map(({ i }, k) => [i, tokenCount?.characters[k]]))
  const sizeOn = draft.width !== null && draft.height !== null
  const tileW = draft.width ?? presetWs.params.width
  const tileH = draft.height ?? presetWs.params.height
  const dragStart = useRef<{ x: number; w: number } | null>(null)
  const tilePx = Math.max(80, (window.innerWidth - formWidth - 560) / columns)
  const thumbEdge = thumbWidth(Math.max(tilePx, (tilePx * tileH) / tileW))

  return (
    <div className="scene-detail">
      <div className="scene-detail-head">
        <button {...help('detail.back')} className="ghost" onClick={onBack}>
          {backLabel}
        </button>
        <input {...help('detail.name')} className="scene-name" value={draft.name} onChange={(e) => set({ name: e.target.value })} aria-label="씬 이름" />
        <span className="spacer" />
        <div {...help('scene.reserve')} className="counter">
          <span className="muted">예약</span>
          <button className="ghost" onClick={() => void api.reserveScene(scene.id, -1)} aria-label="예약 감소">
            −
          </button>
          <span>{scene.reserved}</span>
          <button className="ghost" onClick={() => void api.reserveScene(scene.id, 1)} aria-label="예약 증가">
            +
          </button>
        </div>
        <button {...help('detail.one')} onClick={() => api.generateOne(scene.id).catch((e: unknown) => onError((e as Error).message))}>이 씬 1장 생성</button>
        <button {...help('detail.folder')} className="ghost" onClick={() => api.openSceneFolder(scene.id).catch((e: unknown) => onError((e as Error).message))}>
          폴더 열기
        </button>
      </div>

      <div className="scene-detail-body" style={{ gridTemplateColumns: `${formWidth}px 10px minmax(0, 1fr)` }}>
        <div className="scene-form">
          <label className="field">
            <span {...help('detail.prompt')}>씬 프롬프트 (베이스 프롬프트 다음 줄에 붙음)</span>
            <PromptEditor value={draft.prompt} onChange={(prompt) => set({ prompt })} rows={5} ariaLabel="씬 프롬프트" />
          </label>
          <TokenMeter ws={presetWs} scene={sceneInput} />
          <label className="field">
            <span {...help('detail.negative')}>씬 네거티브 (프리셋 네거티브 뒤에 붙음)</span>
            <PromptEditor value={draft.negativePrompt} onChange={(negativePrompt) => set({ negativePrompt })} rows={2} ariaLabel="씬 네거티브" />
          </label>

          <div className="field">
            <span {...help('param.resolution')}>해상도</span>
            <ResolutionPicker
              width={tileW}
              height={tileH}
              inactive={!sizeOn}
              lead={
                <button
                  role="radio"
                  aria-checked={!sizeOn}
                  className={!sizeOn ? 'res-chip on' : 'res-chip'}
                  onClick={() => set({ width: null, height: null })}
                  title="프리셋(베이스)의 해상도를 그대로 씁니다"
                >
                  <span>베이스 따름</span>
                  <small>
                    {presetWs.params.width}×{presetWs.params.height}
                  </small>
                </button>
              }
              onChange={(size) =>
                // Picking the base size again means "follow the base", not a fixed copy of it.
                size.width === presetWs.params.width && size.height === presetWs.params.height ? set({ width: null, height: null }) : set(size)
              }
            />
          </div>

          <div className="field own-chars">
            <div className="row spread">
              <label {...help('detail.own')} className="check">
                <span className="switch">
                  <input type="checkbox" checked={draft.ownCharactersOn} onChange={(e) => set({ ownCharactersOn: e.target.checked })} />
                  <span />
                </span>
                <strong>씬 전용 캐릭터</strong>
              </label>
              <div className="row">
                <button {...help('detail.importChars')} className="ghost" onClick={() => void importPresetCharacters()} disabled={!presetWs.characterIds.length}>
                  프리셋 캐릭터 가져오기
                </button>
                <button {...help('detail.addChar')}
                  className="ghost"
                  onClick={() => set({ ownCharacters: [...draft.ownCharacters, { name: '', prompt: '', negativePrompt: '', enabled: true, refs: [] }] })}
                >
                  + 추가
                </button>
              </div>
            </div>
            <small className="muted">
              {draft.ownCharactersOn ? '이 씬은 아래 캐릭터만 보냅니다. 프리셋의 캐릭터 선택은 무시합니다.' : '꺼져 있으면 프리셋에서 켠 캐릭터를 보냅니다.'}
            </small>
            {draft.ownCharactersOn && presetWs.params.useCoords && draft.ownCharacters.some((c) => c.enabled) && (
              <PositionEditor
                width={tileW}
                height={tileH}
                snap={!isV5(presetWs.params.model)}
                markers={draft.ownCharacters.flatMap((c, i) => (c.enabled ? [{ key: String(i), label: c.name, ...(c.center ? { center: c.center } : {}) }] : []))}
                onChange={(key, center) => setChar(Number(key), { center })}
              />
            )}
            {draft.ownCharacters.map((c, i) => (
              <div key={i} className={c.enabled && draft.ownCharactersOn ? 'char-card' : 'char-card off'}>
                <div className="row">
                  <span {...help('detail.charOn')} className="switch">
                    <input type="checkbox" checked={c.enabled} onChange={(e) => setChar(i, { enabled: e.target.checked })} aria-label="이 캐릭터 보내기" />
                    <span />
                  </span>
                  <input {...help('detail.charName')} value={c.name} placeholder={`캐릭터 ${i + 1}`} onChange={(e) => setChar(i, { name: e.target.value })} />
                  {ownTokens.get(i) !== undefined && <span className="badge" title="이 캐릭터 프롬프트의 토큰 수">{ownTokens.get(i)} 토큰</span>}
                  <button {...help('detail.charRemove')} className="icon" onClick={() => set({ ownCharacters: draft.ownCharacters.filter((_, j) => j !== i) })} aria-label="캐릭터 삭제">
                    ×
                  </button>
                </div>
                <PromptEditor value={c.prompt} onChange={(prompt) => setChar(i, { prompt })} rows={2} placeholder="캐릭터 프롬프트" />
                <PromptEditor value={c.negativePrompt} onChange={(negativePrompt) => setChar(i, { negativePrompt })} rows={1} placeholder="캐릭터 네거티브" />
                <SceneCharRefs
                  refs={c.refs}
                  model={presetWs.params.model}
                  onChange={(refs) => setChar(i, { refs })}
                  onError={onError}
                />
              </div>
            ))}
          </div>
          <FinalPrompt ws={presetWs} scene={sceneInput} />
        </div>

        <div {...help('split.handle')}
          className="split-handle"
          role="separator"
          aria-orientation="vertical"
          aria-label="설정 영역 너비 조절"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            dragStart.current = { x: e.clientX, w: formWidth }
          }}
          onPointerMove={(e) => {
            if (!dragStart.current) return
            onFormWidth(Math.max(280, Math.min(1000, Math.round(dragStart.current.w + e.clientX - dragStart.current.x))))
          }}
          onPointerUp={() => (dragStart.current = null)}
        />
        <div className="scene-images">
          <div className="row spread scene-images-bar">
            <strong>이미지 {images.length}장</strong>
            <label {...help('images.favorites')} className="check">
              <input type="checkbox" checked={favOnly} onChange={(e) => setFavOnly(e.target.checked)} />
              <span>즐겨찾기만</span>
            </label>
            <span className="spacer" />
            <button {...help('sel.editor')} className="ghost" onClick={() => sendToEditor({ sceneIds: [scene.id] })} disabled={!images.length}>
              편집기로
            </button>
            <QuickConfirm
              helpId="sceneSel.keepFavorites"
              label="즐겨찾기 외 삭제"
              disabled={!images.some((i) => !i.favorite)}
              onConfirm={() =>
                api
                  .bulkImages(scene.presetId, 'delete-unfavorited', [scene.id])
                  .then((r) => trashToast(`즐겨찾기 아닌 이미지 ${r.count}장을 휴지통으로 보냈습니다`, r.undo), (e: unknown) => onError((e as Error).message))
              }
            />
            <label {...help('images.columns')} className="row">
              <span className="muted">한 줄에</span>
              <select value={columns} onChange={(e) => onColumns(Number(e.target.value))}>
                {[2, 3, 4, 5, 6, 8, 10].map((n) => (
                  <option key={n} value={n}>
                    {n}장
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="thumbs scene-thumbs" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
            {images.map((img, i) => (
              <div
                key={img.id}
                className="thumb"
                draggable
                onDragStart={(e) => dragImage(e, { imageId: img.id, path: img.path })}
                onClick={() => setViewer(i)}
                onContextMenu={(e) => {
                  e.preventDefault()
                  onImageMenu(img, e)
                }}
                style={{ aspectRatio: `${tileW} / ${tileH}` }}
                title="클릭: 크게 보기"
              >
                <img
                  src={thumbUrl(img.id, thumbEdge, thumbEdge)}
                  alt=""
                  loading="lazy"
                />
                <button
                  className={img.favorite ? 'quick fav on' : 'quick fav'}
                  title={img.favorite ? '즐겨찾기 해제' : '즐겨찾기'}
                  onClick={(e) => {
                    e.stopPropagation()
                    void api.favoriteImage(img.id)
                  }}
                >
                  {img.favorite ? '★' : '☆'}
                </button>
                <QuickConfirm helpId="images.trash" className="quick del" label="🗑" armed="삭제?" onConfirm={() => void api.trashImage(img.id).then((r) => trashToast('휴지통으로 보냈습니다', r.undo), (e: unknown) => onError((e as Error).message))} />
              </div>
            ))}
          </div>
        </div>
      </div>

      {viewer !== null && <Lightbox images={images} index={viewer} onIndex={setViewer} onClose={() => setViewer(null)} onContextMenu={onImageMenu} />}
    </div>
  )
}
