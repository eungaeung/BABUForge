/** The right-click menu of images: its entries, their order and which ones show (a setting). */

export type ImageMenuAction =
  | 'presetInpaint'
  | 'presetI2I'
  | 'inpaint'
  | 'i2i'
  | 'reference'
  | 'vibe'
  | 'metadata'
  | 'editor'
  | 'copy'
  | 'saveAs'
  | 'reveal'
  | 'rename'
  | 'move'
  | 'favorite'
  | 'trash'

export type ImageMenuSeparator = 'sep1' | 'sep2' | 'sep3' | 'sep4' | 'sep5'

export interface ImageMenuEntry {
  id: ImageMenuAction | ImageMenuSeparator
  on: boolean
}

export const IMAGE_MENU_LABEL: Record<ImageMenuAction, string> = {
  presetInpaint: '이 프리셋에서 인페인팅…',
  presetI2I: '이 프리셋에서 I2I',
  inpaint: '인페인팅…',
  i2i: 'I2I (이 이미지로 이어 그리기)',
  reference: '레퍼런스 추가 (메인에서 켜짐)',
  vibe: '바이브로 추가 (메인에서 켜짐)',
  metadata: '메타데이터 보기',
  editor: '편집기로 보내기',
  copy: '이미지 복사',
  saveAs: '다른 이름으로 저장…',
  reveal: '파일 탐색기에서 보기',
  rename: '이름 바꾸기',
  move: '다른 폴더로 옮기기…',
  favorite: '즐겨찾기',
  trash: '삭제 (휴지통으로)'
}

/** Entries that only some screens have. */
export const IMAGE_MENU_ONLY: Partial<Record<ImageMenuAction, string>> = {
  presetInpaint: '씬 탭에서만',
  presetI2I: '씬 탭에서만',
  rename: '라이브러리에서만',
  move: '라이브러리에서만'
}

export const isSeparator = (id: ImageMenuEntry['id']): id is ImageMenuSeparator => id.startsWith('sep')

/** sep4 and sep5 are spare separators, off until the user wants them. */
export const DEFAULT_IMAGE_MENU: ImageMenuEntry[] = (
  [
    'presetInpaint',
    'presetI2I',
    'sep1',
    'inpaint',
    'i2i',
    'reference',
    'vibe',
    'sep2',
    'metadata',
    'editor',
    'copy',
    'saveAs',
    'reveal',
    'sep3',
    'rename',
    'move',
    'favorite',
    'trash',
    'sep4',
    'sep5'
  ] as const
).map((id) => ({ id, on: id !== 'sep4' && id !== 'sep5' }))

/**
 * Keeps known entries in the stored order, once each. Entries the stored list does not have (new
 * in this version) go in behind the one they follow by default.
 */
export function sanitizeImageMenu(input: unknown): ImageMenuEntry[] {
  const out: ImageMenuEntry[] = []
  for (const e of Array.isArray(input) ? (input as Partial<ImageMenuEntry>[]) : []) {
    const known = DEFAULT_IMAGE_MENU.find((d) => d.id === e?.id)
    if (known && !out.some((o) => o.id === known.id)) out.push({ id: known.id, on: typeof e.on === 'boolean' ? e.on : known.on })
  }
  if (!out.length) return DEFAULT_IMAGE_MENU.map((e) => ({ ...e }))
  DEFAULT_IMAGE_MENU.forEach((d, i) => {
    if (out.some((o) => o.id === d.id)) return
    const before = DEFAULT_IMAGE_MENU[i - 1]
    out.splice(before ? out.findIndex((o) => o.id === before.id) + 1 : 0, 0, { ...d })
  })
  return out
}

/** What a screen shows: entries that are on and that it has, without separators that divide nothing. */
export function visibleImageMenu(entries: ImageMenuEntry[], available: (id: ImageMenuAction) => boolean): ImageMenuEntry['id'][] {
  const shown = entries.filter((e) => e.on && (isSeparator(e.id) || available(e.id))).map((e) => e.id)
  return shown.filter((id, i) => !isSeparator(id) || (shown.slice(0, i).some((x) => !isSeparator(x)) && shown[i + 1] !== undefined && !isSeparator(shown[i + 1]!)))
}
