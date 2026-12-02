import type { ImageRecord } from '@shared/api'
import { api, imageUrl } from '../api'
import { LightboxNav } from './LightboxNav'
import { failNotice, trashToast } from './notices'

interface Props {
  images: ImageRecord[]
  index: number
  onIndex: (i: number) => void
  onClose: () => void
  onContextMenu?: (img: ImageRecord, e: React.MouseEvent) => void
}

/** Full-window viewer. The wheel moves between images; LightboxNav has the buttons and keys. */
export function Lightbox({ images, index, onIndex, onClose, onContextMenu }: Props): React.JSX.Element {
  // Missing for a moment after the last image was deleted; LightboxNav then steps back or closes.
  const img = images[index]
  return (
    <div
      className="lightbox"
      onClick={onClose}
      onWheel={(e) => onIndex(Math.max(0, Math.min(images.length - 1, index + (e.deltaY > 0 ? 1 : -1))))}
      role="dialog"
      aria-label="이미지 보기"
    >
      {img && (
        <img
          src={imageUrl(img.id)}
          alt=""
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => {
            e.preventDefault()
            onContextMenu?.(img, e)
          }}
        />
      )}
      <LightboxNav
        index={index}
        count={images.length}
        onIndex={onIndex}
        onClose={onClose}
        favorite={!!img?.favorite}
        onFavorite={() => img && void api.favoriteImage(img.id).catch(failNotice)}
        onTrash={() => img && void api.trashImage(img.id).then((r) => trashToast('휴지통으로 보냈습니다', r.undo), failNotice)}
      />
      {img && (
        <div className="lightbox-bar" onClick={(e) => e.stopPropagation()}>
          {index + 1} / {images.length} · {img.width}×{img.height} · 시드 {img.seed ?? '-'}
        </div>
      )}
    </div>
  )
}
