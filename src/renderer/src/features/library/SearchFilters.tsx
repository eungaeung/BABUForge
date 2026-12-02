import { help } from '../../help/content'
import type { ImageSource } from '@shared/api'
import { MODEL_CHOICES, pickerModel } from '@shared/nai/models'
import { CharacterFilter } from './CharacterFilter'

export interface Filters {
  sources: ImageSource[]
  favorite: boolean
  period: 'all' | '1' | '7' | '30'
  model: string
  text: string
  shape: 'all' | 'portrait' | 'landscape' | 'square'
  /** Character card ids. */
  characters: number[]
  charactersAll: boolean
  order: 'newest' | 'oldest'
}

export const DEFAULT_FILTERS: Filters = { sources: [], favorite: false, period: 'all', model: '', text: '', shape: 'all', characters: [], charactersAll: false, order: 'newest' }
export const SOURCE_LABEL: Record<ImageSource, string> = { basic: '메인', scene: '씬', upscale: '업스케일', external: '외부', edited: '편집' }

export const modelLabel = (m: string | null): string =>
  m ? (MODEL_CHOICES.find((c) => c.id === pickerModel(m))?.label.replace('NAI Diffusion ', '') ?? m) + (m.endsWith('-medium') ? ' Medium' : '') : '-'

/** Filters of the library's "전체 검색" view. */
export function SearchFilters(props: { filters: Filters; setF: (patch: Partial<Filters>) => void; setFilters: (f: Filters) => void; models: string[] }): React.JSX.Element {
  const { filters, setF, setFilters, models } = props
  return (
    <>
      <input {...help('find.text')} className="search" placeholder="태그·파일 이름 (쉼표로 여러 개, -태그는 제외)" value={filters.text} onChange={(e) => setF({ text: e.target.value })} />
      <small className="muted">예: silver hair, smile, -nsfw → 은발이면서 웃는, nsfw가 아닌 이미지</small>
      <CharacterFilter selected={filters.characters} all={filters.charactersAll} onChange={setF} />
      <div className="field">
        <span>해상도</span>
        <div className="segmented">
          {(
            [
              ['all', '전체'],
              ['portrait', '세로'],
              ['landscape', '가로'],
              ['square', '정사각']
            ] as const
          ).map(([id, label]) => (
            <button {...help('find.shape')} key={id} className={filters.shape === id ? 'seg active' : 'seg'} onClick={() => setF({ shape: id })}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <span>출처</span>
        <div className="chips">
          {(Object.keys(SOURCE_LABEL) as ImageSource[]).map((s) => (
            <button {...help('find.source')}
              key={s}
              className={filters.sources.includes(s) ? 'chip on' : 'chip'}
              onClick={() => setF({ sources: filters.sources.includes(s) ? filters.sources.filter((x) => x !== s) : [...filters.sources, s] })}
            >
              {SOURCE_LABEL[s]}
            </button>
          ))}
        </div>
      </div>
      <label {...help('images.favorites')} className="check">
        <input type="checkbox" checked={filters.favorite} onChange={(e) => setF({ favorite: e.target.checked })} />
        <span>즐겨찾기만</span>
      </label>
      <label {...help('find.period')} className="field">
        <span>기간</span>
        <select value={filters.period} onChange={(e) => setF({ period: e.target.value as Filters['period'] })}>
          <option value="all">전체</option>
          <option value="1">오늘 (24시간)</option>
          <option value="7">최근 7일</option>
          <option value="30">최근 30일</option>
        </select>
      </label>
      <label {...help('find.model')} className="field">
        <span>모델</span>
        <select value={filters.model} onChange={(e) => setF({ model: e.target.value })}>
          <option value="">전체</option>
          {models.map((m) => (
            <option key={m} value={m}>
              {modelLabel(m)}
            </option>
          ))}
        </select>
      </label>
      <label {...help('find.order')} className="field">
        <span>정렬</span>
        <select value={filters.order} onChange={(e) => setF({ order: e.target.value as Filters['order'] })}>
          <option value="newest">최신 먼저</option>
          <option value="oldest">오래된 것 먼저</option>
        </select>
      </label>
      <button {...help('find.reset')} className="ghost" onClick={() => setFilters(DEFAULT_FILTERS)}>
        필터 초기화
      </button>
    </>
  )
}
