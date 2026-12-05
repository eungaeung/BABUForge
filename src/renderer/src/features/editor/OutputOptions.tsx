import { help } from '../../help/content'
import type { EditorOptions, FormatChoice } from '@shared/editor'
import { api } from '../../api'

const FORMAT_LABEL: Record<FormatChoice, string> = { original: '원본 형식 유지', png: 'PNG', webp: 'WebP', jpeg: 'JPEG' }

/** Where and how the Editor writes its results. */
export function OutputOptions(props: {
  opts: EditorOptions
  set: (patch: Partial<EditorOptions>) => void
  mode: 'upscale' | 'rembg' | 'convert' | 'paint' | 'director'
  scale: number
  paintSuffix: string
  onPaintSuffix: (v: string) => void
  fail: (e: unknown) => void
}): React.JSX.Element {
  const { opts, set, mode, scale, paintSuffix, onPaintSuffix, fail } = props
  return (
    <section className="opt-group">
      <h3>출력</h3>
      <label {...help('out.format')} className="field">
        <span>형식</span>
        <select value={opts.format} onChange={(e) => set({ format: e.target.value as FormatChoice })}>
          {(Object.keys(FORMAT_LABEL) as FormatChoice[]).map((f) => (
            <option key={f} value={f}>
              {FORMAT_LABEL[f]}
            </option>
          ))}
        </select>
      </label>
      {(opts.format === 'webp' || opts.format === 'jpeg' || opts.format === 'original') && (
        <label {...help('out.quality')} className="field">
          <span>
            품질 {opts.quality}
            {opts.format === 'webp' && opts.quality >= 100 ? ' (무손실)' : ''}
            {opts.format === 'original' && <small className="muted"> · 원본이 WebP·JPEG일 때만</small>}
          </span>
          <input type="range" min={1} max={100} value={opts.quality} onChange={(e) => set({ quality: Number(e.target.value) })} />
        </label>
      )}
      <label {...help('out.meta')} className="check">
        <input type="checkbox" checked={opts.keepMeta} onChange={(e) => set({ keepMeta: e.target.checked })} />
        <span>메타데이터(프롬프트·설정) 유지</span>
      </label>
      {!opts.keepMeta && <small className="muted">결과에서 메타데이터를 지웁니다. NovelAI가 투명도에 숨겨 넣는 정보도 함께 지웁니다.</small>}
      <div className="field">
        <span>저장 위치</span>
        <div className="segmented">
          <button {...help('out.beside')} className={opts.outputMode === 'beside' ? 'seg active' : 'seg'} onClick={() => set({ outputMode: 'beside' })}>
            원본 옆
          </button>
          <button {...help('out.folder')} className={opts.outputMode === 'folder' ? 'seg active' : 'seg'} onClick={() => set({ outputMode: 'folder' })}>
            지정 폴더
          </button>
        </div>
        {opts.outputMode === 'folder' && (
          <div className="row">
            <input {...help('out.folder')} value={opts.outputDir} placeholder="출력 폴더" onChange={(e) => set({ outputDir: e.target.value })} spellCheck={false} />
            <button {...help('out.pick')} className="ghost" onClick={() => api.pickFolder().then((r) => r.path && set({ outputDir: r.path }), fail)}>
              찾기
            </button>
          </div>
        )}
      </div>
      {mode === 'director' ? (
        <small className="muted">결과는 툴 이름을 붙인 새 파일로 저장합니다 (예: 그림_bg.png). 원본은 그대로 둡니다.</small>
      ) : mode === 'paint' ? (
        <label {...help('out.suffix')} className="field">
          <span>이름 뒤에 붙일 글자</span>
          <input value={paintSuffix} onChange={(e) => onPaintSuffix(e.target.value.replace(/[<>:"/\\|?*]/g, ''))} spellCheck={false} />
          <small className="muted">원본은 그대로 두고 새 파일로 저장합니다.</small>
        </label>
      ) : (
      <label {...help('out.suffix')} className="field">
        <span>이름 뒤에 붙일 글자{mode === 'upscale' ? ` (${'{scale}'} = 배율)` : ''}</span>
        <input value={opts.suffix} onChange={(e) => set({ suffix: e.target.value })} spellCheck={false} />
        <small className="muted">
          예: 그림{opts.suffix.replaceAll('{scale}', String(scale))}.{opts.format === 'original' ? 'png' : opts.format === 'jpeg' ? 'jpg' : opts.format}. 같은 이름이
          있으면 _2를 붙이고 덮어쓰지 않습니다.
        </small>
      </label>
      )}
    </section>
  )
}
