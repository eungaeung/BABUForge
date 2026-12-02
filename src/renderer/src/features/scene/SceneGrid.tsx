import { help, type HelpId } from '../../help/content'
import { useLayoutEffect, useRef, useState } from 'react'
import type { SceneCard } from '@shared/scenes'
import { folderPath } from '@shared/tree'
import { useTree } from '../../components/tree/useTree'
import type { QueueJob } from '@shared/api'
import { durationText, useEta } from '../../components/QueuePanel'
import { api, sendToEditor, thumbUrl, thumbWidth } from '../../api'
import { ConfirmItem, ContextMenu, MenuItem } from '../../components/tree/TreeView'
import { showError, toast, trashToast } from '../../components/notices'

interface Props {
  presetId: number
  folderId: number | null
  scenes: SceneCard[]
  columns: number
  onColumns: (n: number) => void
  ratio: 'portrait' | 'landscape' | 'square'
  onRatio: (r: 'portrait' | 'landscape' | 'square') => void
  onOpen: (id: number) => void
  /** Opens the scene settings in a window over the grid. */
  onQuickEdit: (id: number) => void
  onError: (message: string) => void
  onNotice: (message: string) => void
  onPresetImported: (id: number) => void
  /** Queue jobs, for progress, the scene being made and failed scenes. */
  jobs: QueueJob[]
  /** Reservations are made one image per scene in turn (설정 sceneTurns). */
  turns: boolean
}

/** Picks another preset (for copying or moving a scene there). */
function PresetChooser(props: { exclude: number; title: string; onPick: (id: number) => void; onClose: () => void }): React.JSX.Element {
  const tree = useTree('scene_preset')
  const [q, setQ] = useState('')
  const rows = tree.data.items
    .filter((i) => i.id !== props.exclude)
    .map((i) => ({ id: i.id, label: [...folderPath(tree.data.folders, i.folderId).map((f) => f.name), i.name].join(' › ') }))
    .filter((r) => r.label.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => a.label.localeCompare(b.label, 'ko'))
  return (
    <div className="modal-backdrop" onMouseDown={props.onClose}>
      <div className="modal" role="dialog" aria-label={props.title} onMouseDown={(e) => e.stopPropagation()}>
        <h3>{props.title}</h3>
        <input className="search" placeholder="프리셋 검색" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <div className="move-list">
          {rows.length === 0 && <span className="muted">다른 프리셋이 없습니다.</span>}
          {rows.map((r) => (
            <button key={r.id} className="menu-item" onClick={() => props.onPick(r.id)}>
              {r.label}
            </button>
          ))}
        </div>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="ghost" onClick={props.onClose}>
            취소
          </button>
        </div>
      </div>
    </div>
  )
}

/** After a preset file is picked: a new preset, over the open one, or after its scenes. */
function ImportChoice(props: { name: string; onPick: (mode: 'new' | 'replace' | 'append') => void; onClose: () => void }): React.JSX.Element {
  return (
    <div className="modal-backdrop" onMouseDown={props.onClose}>
      <div className="modal import-choice" role="dialog" aria-label="프리셋 불러오기" onMouseDown={(e) => e.stopPropagation()}>
        <h3>프리셋 불러오기 · {props.name}</h3>
        <button className="choice" onClick={() => props.onPick('new')}>
          <strong>새 프리셋으로</strong>
          <small>지금 프리셋과 같은 폴더에 새 프리셋을 만듭니다.</small>
        </button>
        <button className="choice" onClick={() => props.onPick('append')}>
          <strong>지금 프리셋 뒤에 이어 붙이기</strong>
          <small>파일의 씬들을 지금 프리셋의 마지막 씬 뒤에 더합니다. 베이스 프롬프트와 파라미터는 그대로 둡니다.</small>
        </button>
        <button className="choice" onClick={() => props.onPick('replace')}>
          <strong>지금 프리셋 덮어쓰기</strong>
          <small>
            베이스 프롬프트·파라미터와 씬 목록을 파일 내용으로 바꿉니다. 이름이 같은 씬은 이미지를 그대로 두고 설정만 바뀝니다. 파일에 없는 씬은 목록에서
            빠집니다(이미지 파일은 폴더에 남음).
          </small>
        </button>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="ghost" onClick={props.onClose}>
            취소
          </button>
        </div>
      </div>
    </div>
  )
}

type Drop = { id: number | 'end'; side: 'before' | 'after' } | null

/** Two clicks to confirm, for actions that remove files. */
function ConfirmButton(props: { onConfirm: () => void; disabled?: boolean; helpId: HelpId; children: React.ReactNode }): React.JSX.Element {
  const [armed, setArmed] = useState(false)
  return (
    <button
      {...help(props.helpId)}
      className={armed ? 'danger' : 'ghost danger-text'}
      disabled={props.disabled}
      onClick={() => (armed ? (setArmed(false), props.onConfirm()) : setArmed(true))}
      onBlur={() => setArmed(false)}
    >
      {armed ? '한 번 더 누르면 실행' : props.children}
    </button>
  )
}

/** Card grid of a preset's scenes, with the preset control bar and selection mode. */
/**
 * Where each preset's scene list was scrolled to and what "씬 찾기" held. The list closes while a
 * scene is open, so coming back puts it where it was instead of at the top. Kept until the app
 * restarts.
 */
const listState = new Map<number, { top: number; query: string }>()

export function SceneGrid(p: Props): React.JSX.Element {
  const { presetId, scenes } = p
  const [menu, setMenu] = useState<{ scene: SceneCard; x: number; y: number } | null>(null)
  const [renaming, setRenaming] = useState<number | null>(null)
  const [dragId, setDragId] = useState<number | null>(null)
  const [drop, setDrop] = useState<Drop>(null)
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [query, setQuery] = useState(() => listState.get(p.presetId)?.query ?? '')
  const grid = useRef<HTMLDivElement>(null)
  const [setTo, setSetTo] = useState('1')
  const [transfer, setTransfer] = useState<{ scene: SceneCard; move: boolean } | null>(null)
  const [importing, setImporting] = useState<{ data: unknown; name: string } | null>(null)
  // "씬 찾기": cards whose name has the text. Reordering by drag is off while filtering.
  const q = query.trim().toLowerCase()
  const shown = q ? scenes.filter((s) => s.name.toLowerCase().includes(q)) : scenes

  // Back to the remembered position when the list opens (or another preset's list replaces it).
  useLayoutEffect(() => {
    const el = grid.current
    const top = listState.get(presetId)?.top ?? 0
    setQuery(listState.get(presetId)?.query ?? '')
    if (!el) return
    el.scrollTop = top
    // Cards still being laid out can make the list too short for a moment; try a few frames.
    let tries = 0
    let frame = 0
    const again = (): void => {
      if (Math.abs(el.scrollTop - top) <= 1 || tries++ > 10) return
      el.scrollTop = top
      frame = requestAnimationFrame(again)
    }
    frame = requestAnimationFrame(again)
    return () => cancelAnimationFrame(frame)
  }, [presetId])
  const remember = (patch: Partial<{ top: number; query: string }>): void => {
    listState.set(presetId, { top: 0, query: '', ...listState.get(presetId), ...patch })
  }
  const run = <T,>(promise: Promise<T>, done?: (v: T) => void): void => {
    promise.then(done, (e: unknown) => p.onError((e as Error).message))
  }
  const reserved = scenes.reduce((n, s) => n + s.reserved, 0)
  const ids = new Set(scenes.map((s) => s.id))
  const presetJobs = p.jobs.filter((j) => j.sceneId !== undefined && ids.has(j.sceneId))
  const eta = useEta(presetJobs)
  const running = presetJobs.find((j) => j.status === 'running')
  const runningScene = running ? scenes.find((s) => s.id === running.sceneId) : undefined
  // A scene counts as failed until a later job for it succeeds or the list is cleared.
  const failed = new Map<number, QueueJob>()
  for (const j of presetJobs) {
    if (j.status === 'failed' && j.done < j.total) failed.set(j.sceneId!, j)
    else if (j.status === 'done' || j.status === 'running' || j.status === 'pending') failed.delete(j.sceneId!)
  }
  // Card box in CSS pixels; the cover thumbnail must fill both sides.
  const cardW = (window.innerWidth * 0.72) / p.columns
  const cardH = cardW * ({ portrait: 3 / 2, landscape: 2 / 3, square: 1 }[p.ratio])
  const coverUrl = (id: number): string => thumbUrl(id, thumbWidth(cardW), thumbWidth(cardH))
  const sel = [...selected].filter((id) => scenes.some((s) => s.id === id))
  const toggleSel = (id: number): void =>
    setSelected((cur) => {
      const n = new Set(cur)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  const dropOn = (targetId: number | 'end'): void => {
    if (dragId === null) return
    if (targetId === 'end') run(api.moveScene(dragId, null))
    else if (targetId !== dragId) {
      // "after" a card means before the next one.
      const i = scenes.findIndex((s) => s.id === targetId)
      const beforeId = drop?.side === 'after' ? (scenes[i + 1]?.id ?? null) : targetId
      if (beforeId !== dragId) run(api.moveScene(dragId, beforeId))
    }
    setDragId(null)
    setDrop(null)
  }

  const importFile = (file: File): void => {
    file
      .text()
      .then((t) => {
        const data = JSON.parse(t) as { name?: unknown }
        setImporting({ data, name: typeof data.name === 'string' ? data.name : file.name })
      })
      .catch(() => p.onError('JSON 파일을 읽지 못했습니다.'))
  }
  const finishImport = (mode: 'new' | 'replace' | 'append'): void => {
    const data = importing?.data
    setImporting(null)
    run(api.importPreset(data, p.folderId, mode === 'new' ? undefined : { mode, presetId }), (r) => {
      if (mode === 'new') p.onPresetImported(r.presetId)
      else p.onNotice(mode === 'replace' ? '프리셋을 파일 내용으로 바꿨습니다' : '파일의 씬을 뒤에 이어 붙였습니다')
    })
  }

  return (
    <div className="scene-grid-wrap">
      <div className="scene-toolbar">
        <button {...help('scene.reserveAll')} className="ghost" onClick={() => run(api.reserveAll(presetId, 1))} disabled={!scenes.length}>
          전체 예약 +1
        </button>
        <button {...help('scene.clearAll')} className="ghost" onClick={() => run(api.clearReservations(presetId))} disabled={!reserved}>
          예약 모두 취소
        </button>
        <span className="muted">
          예약 {reserved}장{runningScene ? ` · 생성 중: ${runningScene.name}` : ''}
          {eta !== null ? ` · 남은 예상 ${durationText(eta)}` : ''}
        </span>
        {failed.size > 0 && (
          <button className="ghost danger-text" title="실패한 씬의 남은 장수를 다시 대기열에 넣습니다" onClick={() => [...failed.values()].forEach((j) => run(api.retryJob(j.id)))}>
            실패한 씬 {failed.size}개 다시
          </button>
        )}
        <span className="sep" />
        <button className="ghost" title="저장 폴더에서 직접 넣거나 지우거나 옮긴 이미지를 반영합니다" onClick={() => run(api.syncPreset(presetId), (r) => p.onNotice(r.message))}>
          프리셋 동기화
        </button>
        <button {...help('scene.export')} className="ghost" onClick={() => run(api.exportPreset(presetId))}>
          내보내기
        </button>
        <label className="ghost-btn small" title="BABUForge 프리셋 파일(.json)을 새 프리셋으로, 또는 지금 프리셋에 불러옵니다">
          불러오기
          <input
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) importFile(f)
              e.target.value = ''
            }}
          />
        </label>
        <button
          className="ghost"
          title="각 씬의 즐겨찾기 이미지(없으면 가장 최근 1장)를 zip 하나로 저장합니다"
          onClick={() => run(api.zipScenes(presetId), (r) => r.saved && p.onNotice(`이미지 ${r.count}장을 zip으로 저장했습니다`))}
          disabled={!scenes.some((s) => s.imageCount)}
        >
          이미지 zip
        </button>
        <span className="spacer" />
        <label className="check small" title="켜면 예약 생성 때 모든 씬을 한 장씩 돌아가며 만듭니다. 중간에 멈춰도 씬마다 결과가 고르게 남습니다.">
          <input
            type="checkbox"
            checked={p.turns}
            onChange={(e) => void api.updateSettings({ sceneTurns: e.target.checked }).catch((err: unknown) => showError((err as Error).message))}
          />
          <span>한 장씩 돌아가며</span>
        </label>
        <input {...help('scene.search')} className="search scene-search" placeholder="씬 찾기" value={query} onChange={(e) => {
            setQuery(e.target.value)
            remember({ query: e.target.value })
          }} aria-label="씬 이름 검색" />
        <button {...help('scene.select')} className={selecting ? 'seg active' : 'ghost'} onClick={() => (setSelecting((v) => !v), setSelected(new Set()))}>
          씬 선택
        </button>
        <div className="segmented" title="카드 비율">
          {(
            [
              ['portrait', '세로'],
              ['landscape', '가로'],
              ['square', '정사각']
            ] as const
          ).map(([r, label]) => (
            <button key={r} className={p.ratio === r ? 'seg active' : 'seg'} onClick={() => p.onRatio(r)}>
              {label}
            </button>
          ))}
        </div>
        <label {...help('scene.columns')} className="row">
          <span className="muted">열</span>
          <select value={p.columns} onChange={(e) => p.onColumns(Number(e.target.value))}>
            {[2, 3, 4, 5, 6].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      </div>

      {selecting && (
        <div className="scene-toolbar select-bar">
          <strong>{sel.length}개 선택</strong>
          <button {...help('sel.all')} className="ghost" onClick={() => setSelected(new Set(shown.map((s) => s.id)))}>
            {q ? '보이는 씬 모두 선택' : '전체 선택'}
          </button>
          <button {...help('sel.none')} className="ghost" onClick={() => setSelected(new Set())} disabled={!sel.length}>
            전체 해제
          </button>
          <span className="sep" />
          <button {...help('sceneSel.reserve')} className="ghost" onClick={() => run(api.reserveAll(presetId, 1, sel))} disabled={!sel.length}>
            선택 예약 +1
          </button>
          <button {...help('sceneSel.clear')} className="ghost" onClick={() => run(api.clearReservations(presetId, sel))} disabled={!sel.length}>
            선택 예약 취소
          </button>
          <span {...help('sceneSel.set')} className="set-reserve">
            예약
            <input
              className="counter-input"
              inputMode="numeric"
              aria-label="맞출 예약 장 수"
              value={setTo}
              onChange={(e) => setSetTo(e.target.value.replace(/\D/g, '').slice(0, 4))}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && sel.length && setTo !== '') run(api.setReservations(presetId, Number(setTo), sel))
              }}
            />
            장으로
            <button className="ghost" onClick={() => run(api.setReservations(presetId, Number(setTo), sel))} disabled={!sel.length || setTo === ''}>
              맞추기
            </button>
          </span>
          <button {...help('sceneSel.zip')}
            className="ghost"
            onClick={() => run(api.zipScenes(presetId, sel), (r) => r.saved && p.onNotice(`이미지 ${r.count}장을 zip으로 저장했습니다`))}
            disabled={!sel.length}
          >
            선택 zip
          </button>
          <button {...help('sceneSel.unfavorite')}
            className="ghost"
            onClick={() => run(api.bulkImages(presetId, 'clear-favorites', sel), (r) => p.onNotice(`즐겨찾기 ${r.count}개를 해제했습니다`))}
            disabled={!sel.length}
          >
            즐겨찾기 해제
          </button>
          <button {...help('sel.editor')} className="ghost" onClick={() => sendToEditor({ sceneIds: sel })} disabled={!sel.length}>
            편집기로 보내기
          </button>
          <ConfirmButton
            helpId="sceneSel.keepFavorites"
            disabled={!sel.length}
            onConfirm={() => run(api.bulkImages(presetId, 'delete-unfavorited', sel), (r) => trashToast(`즐겨찾기 아닌 이미지 ${r.count}장을 휴지통으로 보냈습니다`, r.undo))}
          >
            즐겨찾기 외 삭제
          </ConfirmButton>
          <ConfirmButton
            helpId="sceneSel.deleteAll"
            disabled={!sel.length}
            onConfirm={() => run(api.bulkImages(presetId, 'delete-all', sel), (r) => trashToast(`이미지 ${r.count}장을 휴지통으로 보냈습니다`, r.undo))}
          >
            이미지 전부 삭제
          </ConfirmButton>
        </div>
      )}

      <div
        ref={grid}
        className={`scene-grid ratio-${p.ratio}`}
        style={{ gridTemplateColumns: `repeat(${p.columns}, minmax(0, 1fr))` }}
        onScroll={(e) => remember({ top: e.currentTarget.scrollTop })}
      >
        {shown.map((s) => {
          const isDrop = drop?.id === s.id && dragId !== s.id
          return (
            <div
              key={s.id}
              className={`scene-card${s.busy ? ' busy' : ''}${dragId === s.id ? ' dragging' : ''}${isDrop ? ` drop-${drop!.side}` : ''}${
                selecting && selected.has(s.id) ? ' picked' : ''
              }`}
              draggable={!selecting && !q && renaming !== s.id}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = 'move'
                setDragId(s.id)
              }}
              onDragEnd={() => (setDragId(null), setDrop(null))}
              onDragOver={(e) => {
                if (dragId === null || dragId === s.id) return
                e.preventDefault()
                const r = e.currentTarget.getBoundingClientRect()
                const side = e.clientX - r.left < r.width / 2 ? 'before' : 'after'
                if (drop?.id !== s.id || drop.side !== side) setDrop({ id: s.id, side })
              }}
              onDrop={(e) => {
                e.preventDefault()
                dropOn(s.id)
              }}
              onContextMenu={(e) => {
                e.preventDefault()
                setMenu({ scene: s, x: e.clientX, y: e.clientY })
              }}
            >
              <button {...help('scene.card')}
                className="scene-cover"
                onClick={() => (selecting ? toggleSel(s.id) : p.onOpen(s.id))}
                aria-label={selecting ? `${s.name} 선택` : `${s.name} 열기`}
              >
                {s.coverImageId ? <img src={coverUrl(s.coverImageId)} alt="" loading="lazy" draggable={false} /> : <span className="muted">이미지 없음</span>}
                <span className="scene-count">{s.imageCount}장</span>
                {s.busy && <span className="scene-busy">생성 중</span>}
                {!s.busy && failed.has(s.id) && (
                  <span className="scene-failed" title={failed.get(s.id)!.error}>
                    실패
                  </span>
                )}
                {selecting && <span className={selected.has(s.id) ? 'scene-check on' : 'scene-check'}>✓</span>}
              </button>
              {!selecting && (
                <button className="scene-quick-edit" onClick={() => p.onQuickEdit(s.id)} title="이 자리에서 씬 설정 고치기">
                  ✎ 편집
                </button>
              )}
              <div className="scene-card-foot">
                {renaming === s.id ? (
                  <input
                    className="rename"
                    autoFocus
                    defaultValue={s.name}
                    onBlur={(e) => {
                      setRenaming(null)
                      if (e.target.value.trim() && e.target.value !== s.name) run(api.updateScene(s.id, { name: e.target.value }))
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur()
                      if (e.key === 'Escape') setRenaming(null)
                    }}
                  />
                ) : (
                  <span className="scene-name-label" title={s.prompt}>
                    {s.name}
                  </span>
                )}
                <div {...help('scene.reserve')} className="counter small">
                  <button className="ghost" onClick={() => run(api.reserveScene(s.id, -1))} disabled={!s.reserved} aria-label="예약 감소">
                    −
                  </button>
                  <span className={s.reserved ? 'reserved on' : 'reserved'}>{s.reserved}</span>
                  <button className="ghost" onClick={() => run(api.reserveScene(s.id, 1))} aria-label="예약 증가">
                    +
                  </button>
                </div>
              </div>
            </div>
          )
        })}
        {/* New-scene card sits right after the last scene; dropping here moves a scene to the end. */}
        <button {...help('scene.add')}
          className={`scene-card add-card${drop?.id === 'end' ? ' drop-before' : ''}`}
          onClick={() => run(api.createScene(presetId, `씬 ${scenes.length + 1}`))}
          onDragOver={(e) => {
            if (dragId === null) return
            e.preventDefault()
            if (drop?.id !== 'end') setDrop({ id: 'end', side: 'before' })
          }}
          onDragLeave={() => setDrop((d) => (d?.id === 'end' ? null : d))}
          onDrop={(e) => {
            e.preventDefault()
            dropOn('end')
          }}
        >
          <span className="add-plus">+</span>
          <span>새 씬</span>
        </button>
      </div>

      {dragId !== null && <div className="drag-hint">놓을 위치에 파란 선이 표시됩니다</div>}
      {q && shown.length === 0 && <p className="muted empty">"{query.trim()}"이(가) 들어간 씬이 없습니다.</p>}

      {transfer && (
        <PresetChooser
          exclude={presetId}
          title={`"${transfer.scene.name}" ${transfer.move ? '이동' : '복사'}할 프리셋`}
          onClose={() => setTransfer(null)}
          onPick={(target) => {
            const t = transfer
            setTransfer(null)
            api.transferScene(t.scene.id, target, t.move).then(
              () => toast(t.move ? `"${t.scene.name}"을(를) 옮겼습니다` : `"${t.scene.name}"을(를) 복사했습니다`),
              (e: unknown) => showError((e as Error).message)
            )
          }}
        />
      )}
      {importing && <ImportChoice name={importing.name} onPick={finishImport} onClose={() => setImporting(null)} />}

      {menu && (
        <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          <MenuItem onClick={() => p.onOpen(menu.scene.id)}>열기</MenuItem>
          <MenuItem onClick={() => p.onQuickEdit(menu.scene.id)} title="목록을 떠나지 않고 이 자리에서 씬을 고칩니다">창으로 편집</MenuItem>
          <MenuItem onClick={() => setRenaming(menu.scene.id)}>이름 변경</MenuItem>
          <MenuItem onClick={() => run(api.duplicateScene(menu.scene.id))} title="프롬프트와 설정이 같은 씬을 바로 옆에 하나 더 만듭니다 (이미지는 복사하지 않음)">복제 (바로 옆에)</MenuItem>
          <MenuItem onClick={() => run(api.createScene(presetId, '새 씬', menu.scene.id))} title="이 씬 바로 뒤에 빈 씬을 만듭니다">옆에 새 씬</MenuItem>
          <MenuItem onClick={() => setTransfer({ scene: menu.scene, move: false })} title="씬의 프롬프트·해상도·캐릭터 설정을 다른 프리셋에 새 씬으로 복사합니다 (이미지는 복사하지 않음)">
            다른 프리셋으로 복사…
          </MenuItem>
          <MenuItem onClick={() => setTransfer({ scene: menu.scene, move: true })} title="씬을 이미지 폴더와 함께 다른 프리셋으로 옮깁니다">
            다른 프리셋으로 이동…
          </MenuItem>
          <MenuItem onClick={() => run(api.openSceneFolder(menu.scene.id))} title="이 씬의 이미지 폴더를 탐색기에서 엽니다">폴더 열기</MenuItem>
          <ConfirmItem onConfirm={() => run(api.deleteScene(menu.scene.id))}>씬 삭제 (이미지 파일은 남음)</ConfirmItem>
        </ContextMenu>
      )}
    </div>
  )
}
