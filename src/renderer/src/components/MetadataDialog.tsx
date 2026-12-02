import { help } from '../help/content'
import { useState } from 'react'
import type { MetadataField, ParsedMetadata } from '@shared/nai/metadata'
import { MODEL_CHOICES, pickerModel } from '@shared/nai/models'
import { UC_PRESET_CHOICES } from '@shared/nai/presets'

interface Props {
  meta: ParsedMetadata
  onClose: () => void
  /** Called with the fields the user checked. */
  onApply: (fields: Set<MetadataField>) => void
}

const ROWS: { field: MetadataField; label: string; show: (m: ParsedMetadata) => string | undefined }[] = [
  { field: 'prompt', label: '프롬프트', show: (m) => m.prompt },
  { field: 'negativePrompt', label: '네거티브', show: (m) => m.negativePrompt },
  {
    field: 'characters',
    label: '캐릭터 프롬프트',
    show: (m) => m.characters?.map((c, i) => `${i + 1}. ${c.prompt}${c.negativePrompt ? ` / UC: ${c.negativePrompt}` : ''}`).join('\n')
  },
  { field: 'model', label: '모델', show: (m) => (m.model ? MODEL_CHOICES.find((c) => c.id === pickerModel(m.model!))?.label : undefined) },
  { field: 'width', label: '해상도', show: (m) => (m.width && m.height ? `${m.width}×${m.height}` : undefined) },
  { field: 'seed', label: '시드', show: (m) => m.seed?.toString() },
  { field: 'steps', label: '스텝', show: (m) => m.steps?.toString() },
  { field: 'cfgScale', label: 'CFG', show: (m) => m.cfgScale?.toString() },
  { field: 'cfgRescale', label: 'Rescale', show: (m) => m.cfgRescale?.toString() },
  { field: 'sampler', label: '샘플러', show: (m) => m.sampler },
  { field: 'noiseSchedule', label: '노이즈 스케줄', show: (m) => m.noiseSchedule },
  { field: 'ucPreset', label: 'UC 프리셋', show: (m) => UC_PRESET_CHOICES.find((u) => u.id === m.ucPreset)?.label },
  { field: 'qualityToggle', label: '퀄리티 태그', show: (m) => (m.qualityToggle === undefined ? undefined : m.qualityToggle ? '켬' : '끔') }
]

/** Shows each metadata field with a checkbox; only checked fields are applied. */
export function MetadataDialog({ meta, onClose, onApply }: Props): React.JSX.Element {
  const rows = ROWS.map((r) => ({ ...r, value: r.show(meta) })).filter((r) => r.value !== undefined && r.value !== '')
  // Seed is off by default: reusing it on purpose is rarer than reusing the prompt.
  const [checked, setChecked] = useState<Set<MetadataField>>(() => new Set(rows.map((r) => r.field).filter((f) => f !== 'seed')))
  const [showRaw, setShowRaw] = useState(false)
  const toggle = (f: MetadataField): void =>
    setChecked((s) => {
      const n = new Set(s)
      if (n.has(f)) n.delete(f)
      else n.add(f)
      return n
    })

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal meta-modal" role="dialog" aria-label="메타데이터" onMouseDown={(e) => e.stopPropagation()}>
        <div className="row spread">
          <h2>메타데이터</h2>
          {meta.source && <span className="muted">{meta.source}</span>}
        </div>
        {rows.length === 0 ? (
          <p className="muted">읽을 수 있는 생성 정보가 없습니다.</p>
        ) : (
          <div className="meta-rows">
            <div className="row">
              <button {...help('sel.all')} className="ghost" onClick={() => setChecked(new Set(rows.map((r) => r.field)))}>
                전체 선택
              </button>
              <button {...help('sel.none')} className="ghost" onClick={() => setChecked(new Set())}>
                전체 해제
              </button>
            </div>
            {rows.map((r) => (
              <label {...help('meta.row')} key={r.field} className="meta-row">
                <input type="checkbox" checked={checked.has(r.field)} onChange={() => toggle(r.field)} />
                <span className="meta-label">{r.label}</span>
                <span className="meta-value">{r.value}</span>
              </label>
            ))}
            {checked.has('prompt') && <small className="muted">프롬프트를 적용하면 프롬프트 칸이 하나로 합쳐집니다.</small>}
            {checked.has('characters') && <small className="muted">캐릭터는 보관함의 "가져온 캐릭터" 폴더에 새 카드로 만들고 켭니다.</small>}
          </div>
        )}
        <details open={showRaw} onToggle={(e) => setShowRaw(e.currentTarget.open)}>
          <summary {...help('meta.raw')} className="muted">원본 텍스트</summary>
          <pre className="meta-raw">{Object.entries(meta.raw).map(([k, v]) => `${k}: ${v}`).join('\n\n')}</pre>
        </details>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="ghost" onClick={onClose}>
            닫기
          </button>
          <button {...help('meta.apply')} onClick={() => onApply(checked)} disabled={checked.size === 0}>
            선택한 항목 적용
          </button>
        </div>
      </div>
    </div>
  )
}
