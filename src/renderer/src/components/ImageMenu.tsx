import type { ImageRecord } from '@shared/api'
import {
  AudioWaveform,
  Brush,
  Copy,
  Download,
  FolderInput,
  FolderSearch,
  Image,
  ImagePlus,
  Images,
  Info,
  Paintbrush,
  PencilLine,
  SquareDashedMousePointer,
  Star,
  Trash2,
  type LucideIcon
} from 'lucide-react'
import { IMAGE_MENU_LABEL, isSeparator, visibleImageMenu, type ImageMenuAction } from '@shared/image-menu'
import { api, goToTab, openMaskEditor, sendToEditor } from '../api'
import { addAsReference, addAsVibe, useAsI2I } from '../mainWorkspace'
import { useSettings } from '../settingsContext'
import { ConfirmItem, ContextMenu, MenuItem } from './tree/TreeView'
import { toast, trashToast } from './notices'

export const IMAGE_MENU_ICON: Record<ImageMenuAction, LucideIcon> = {
  presetInpaint: SquareDashedMousePointer,
  presetI2I: Images,
  inpaint: Brush,
  i2i: Image,
  reference: ImagePlus,
  vibe: AudioWaveform,
  metadata: Info,
  editor: Paintbrush,
  copy: Copy,
  saveAs: Download,
  reveal: FolderSearch,
  rename: PencilLine,
  move: FolderInput,
  favorite: Star,
  trash: Trash2
}

const HINT: Record<ImageMenuAction, string> = {
  presetInpaint: '마스크를 베이스 프롬프트에 넣어 둡니다. 씬을 옮겨 다니며 그 씬의 프롬프트로 인페인팅할 수 있습니다',
  presetI2I: '이미지를 베이스 프롬프트의 I2I 소스로 넣어 둡니다',
  inpaint: '다시 그릴 곳을 칠하는 창을 엽니다. 칠한 뒤 메인에서 생성하면 그곳만 새로 그립니다',
  i2i: '메인에서 이 이미지를 바탕으로 새 그림을 만듭니다',
  reference: '레퍼런스로 저장하고 메인에서 바로 켭니다. 이미지의 캐릭터나 화풍을 따라 그립니다',
  vibe: '바이브로 저장하고 메인에서 바로 켭니다 (V4.5 전용). 이미지의 분위기를 옮깁니다',
  metadata: '프롬프트와 생성 설정을 보고, 원하는 항목만 가져와 씁니다',
  editor: '편집기에서 업스케일, 그림, 디렉터 도구 등을 쓸 수 있게 엽니다',
  copy: '다른 프로그램에 붙여 넣을 수 있게 이미지를 복사합니다',
  saveAs: '원하는 곳에 다른 이름으로 한 장 더 저장합니다',
  reveal: '이 파일이 있는 폴더를 탐색기에서 엽니다',
  rename: '파일 이름을 바꿉니다',
  move: '이미지 파일을 다른 폴더로 옮깁니다',
  favorite: '즐겨찾기에 넣거나 뺍니다. 즐겨찾기만 모아 볼 수 있습니다',
  trash: '휴지통으로 보냅니다. 한 번 더 눌러야 실행되며, 바로 되돌릴 수 있습니다'
}

/** The image an entry works on: a library record, or just a file. */
export interface MenuTarget {
  path: string
  id?: number
  favorite: boolean
}

interface Props {
  target: MenuTarget
  x: number
  y: number
  onClose: () => void
  onMetadata: () => void
  onError: (message: string) => void
  /** Open scene preset: I2I and inpainting can go into it as well as into Main. */
  presetId?: number | null
  /** Entries only this screen has, or does its own way. */
  actions?: Partial<Record<ImageMenuAction, () => void>>
}

/**
 * Right-click menu for any image. Which entries show, and in what order, is a setting; entries a
 * screen cannot offer are left out.
 */
export function ImageMenu({ target, x, y, onClose, onMetadata, onError, presetId, actions }: Props): React.JSX.Element {
  const entries = useSettings().imageMenu
  const preset = presetId != null ? `preset:${presetId}` : null
  const { path, id } = target
  const input = id !== undefined ? { imageId: id } : { path }
  const run = (p: Promise<unknown>): void => {
    p.catch((e: unknown) => onError((e as Error).message))
  }
  const all: Partial<Record<ImageMenuAction, () => void>> = {
    ...(preset
      ? {
          presetInpaint: () => openMaskEditor(path, preset),
          presetI2I: () => run(useAsI2I(input, preset))
        }
      : {}),
    inpaint: () => openMaskEditor(path),
    i2i: () => run(useAsI2I(input).then(() => goToTab('main'))),
    reference: () => run(addAsReference(input)),
    vibe: () => run(addAsVibe(input)),
    metadata: onMetadata,
    editor: () => sendToEditor(id !== undefined ? { imageIds: [id] } : { paths: [path] }),
    copy: () => run(api.fsAction([path], 'copy').then(() => toast('이미지를 복사했습니다'))),
    saveAs: () => run(api.fsAction([path], 'save-as')),
    reveal: () => run(api.fsAction([path], 'reveal')),
    // By id where there is one: pages that show the image follow those events.
    favorite: () => run(id !== undefined ? api.favoriteImage(id) : api.fsAction([path], target.favorite ? 'unfavorite' : 'favorite')),
    trash: () => run((id !== undefined ? api.trashImage(id) : api.fsAction([path], 'trash')).then((r) => trashToast('휴지통으로 보냈습니다', r.undo))),
    ...actions
  }
  const label = (a: ImageMenuAction): string => {
    if (a === 'favorite' && target.favorite) return '즐겨찾기 해제'
    if (preset && a === 'inpaint') return '메인에서 인페인팅…'
    if (preset && a === 'i2i') return '메인에서 I2I'
    return IMAGE_MENU_LABEL[a]
  }
  const shown = visibleImageMenu(entries, (a) => all[a] !== undefined)
  return (
    <ContextMenu x={x} y={y} onClose={onClose}>
      {shown.length === 0 && <span className="menu-item muted">표시할 항목이 없습니다 (설정 › 우클릭 메뉴)</span>}
      {shown.map((a) => {
        if (isSeparator(a)) return <div key={a} className="menu-sep" />
        const Icon = IMAGE_MENU_ICON[a]
        const body = (
          <>
            <Icon size={15} aria-hidden fill={a === 'favorite' && target.favorite ? 'currentColor' : 'none'} /> {label(a)}
          </>
        )
        return a === 'trash' ? (
          <ConfirmItem key={a} onConfirm={all.trash!} title={HINT.trash}>
            {body}
          </ConfirmItem>
        ) : (
          <MenuItem key={a} onClick={all[a]!} title={HINT[a]}>
            {body}
          </MenuItem>
        )
      })}
    </ContextMenu>
  )
}

export const targetOf = (img: ImageRecord): MenuTarget => ({ path: img.path, id: img.id, favorite: img.favorite })
