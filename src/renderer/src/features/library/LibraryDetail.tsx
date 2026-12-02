import { help } from '../../help/content'
import type { ImageRecord } from '@shared/api'
import type { ParsedMetadata } from '@shared/nai/metadata'
import { Copy } from 'lucide-react'
import { api, fsFileUrl, sendToEditor } from '../../api'
import { toast } from '../../components/notices'
import { modelLabel, SOURCE_LABEL } from './SearchFilters'

interface Item {
  path: string
  name: string
  record: ImageRecord | null
}

/** Right wing of the library: the focused image, its actions and what the app knows about it. */
export function LibraryDetail(props: {
  focusItem: Item
  onView: () => void
  toggleFavorite: (items: Item[]) => void
  setMeta: (m: ParsedMetadata) => void
  fail: (e: unknown) => void
}): React.JSX.Element {
  const { focusItem, toggleFavorite, setMeta, fail } = props
  return (
    <div className="lib-detail">
      <button className="lib-preview" onClick={props.onView} title="크게 보기">
        <img src={fsFileUrl(focusItem.path)} alt="" />
      </button>
      <div className="row lib-actions">
        <button {...help('lib.favorite')} className="ghost" onClick={() => toggleFavorite([focusItem])}>
          {focusItem.record?.favorite ? '★ 즐겨찾기 해제' : '☆ 즐겨찾기'}
        </button>
        <button {...help('lib.meta')} className="ghost" onClick={() => api.fsMetadata(focusItem.path).then(setMeta, fail)}>
          메타데이터
        </button>
        <button {...help('sel.editor')} className="ghost" onClick={() => sendToEditor({ paths: [focusItem.path] })}>
          편집기로
        </button>
        <button {...help('lib.reveal')} className="ghost" onClick={() => void api.fsAction([focusItem.path], 'reveal')}>
          탐색기
        </button>
      </div>
      <dl className="lib-info">
        <dt>파일</dt>
        <dd>{focusItem.name}</dd>
        {focusItem.record ? (
          <>
            <dt>크기</dt>
            <dd>
              {focusItem.record.width}×{focusItem.record.height}
            </dd>
            <dt>출처</dt>
            <dd>{SOURCE_LABEL[focusItem.record.source]}</dd>
            <dt>모델</dt>
            <dd>{modelLabel(focusItem.record.model)}</dd>
            <dt>시드</dt>
            <dd>{focusItem.record.seed ?? '-'}</dd>
            <dt>만든 때</dt>
            <dd>{new Date(focusItem.record.createdAt).toLocaleString()}</dd>
          </>
        ) : (
          <>
            <dt>기록</dt>
            <dd className="muted">앱 밖에서 넣은 파일 (즐겨찾기하면 라이브러리에 기록됨)</dd>
          </>
        )}
        <dt>경로</dt>
        <dd className="path">{focusItem.path}</dd>
      </dl>
      {focusItem.record?.params?.prompt && (
        <div className="lib-prompt">
          <div className="row spread">
            <span className="muted">프롬프트</span>
            <button {...help('lib.copyPrompt')}
              className="ghost small-btn icon-btn"
              onClick={() => void navigator.clipboard.writeText(focusItem.record!.params!.prompt).then(() => toast('프롬프트를 복사했습니다'), fail)}
            >
              <Copy size={13} aria-hidden /> 복사
            </button>
          </div>
          <p>{focusItem.record.params.prompt}</p>
        </div>
      )}
    </div>
  )
}
