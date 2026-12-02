import { help } from '../../help/content'
import { capsOf, defaultsFor, effortOf, hasEffort, isV5, MODEL_CHOICES, NOISE_SCHEDULES, pickerModel, SAMPLERS, withEffort, type Effort } from '@shared/nai/models'
import { UC_PRESET_CHOICES, type UcPreset } from '@shared/nai/presets'
import { ResolutionPicker } from '../../components/ResolutionPicker'
import { MAX_SEED } from '@shared/nai/params'
import type { WorkspaceParams } from '@shared/workspace'
import { useLocal } from '../../hooks/useLocal'

interface Props {
  params: WorkspaceParams
  update: (patch: Partial<WorkspaceParams>) => void
}

/** Rows open until the user folds them: the ones changed most often. */
const DEFAULT_OPEN: Record<string, boolean> = { resolution: true, seed: true }

/** One parameter per row. A folded row shows only its label and current value. */
function Row(props: {
  id: 'model' | 'resolution' | 'seed' | 'sampling'
  label: string
  summary: React.ReactNode
  open: Record<string, boolean>
  toggle: (id: string) => void
  children: React.ReactNode
}): React.JSX.Element {
  const isOpen = props.open[props.id] ?? DEFAULT_OPEN[props.id] ?? false
  return (
    <div className={isOpen ? 'param-row open' : 'param-row'}>
      <button {...help(`param.${props.id}`)} className="param-head" onClick={() => props.toggle(props.id)} aria-expanded={isOpen}>
        <span className={isOpen ? 'chevron open' : 'chevron'}>›</span>
        <span className="param-label">{props.label}</span>
        <span className="param-summary">{props.summary}</span>
      </button>
      {isOpen && <div className="param-body">{props.children}</div>}
    </div>
  )
}

export function ParamsList({ params, update }: Props): React.JSX.Element {
  const [open, setOpen] = useLocal<Record<string, boolean>>('babu.paramRows', {})
  const toggle = (id: string): void => setOpen((o) => ({ ...o, [id]: !(o[id] ?? DEFAULT_OPEN[id] ?? false) }))
  const row = { open, toggle }
  const caps = capsOf(params.model)
  const medium = effortOf(params.model) === 'medium'
  const modelLabel = MODEL_CHOICES.find((m) => m.id === pickerModel(params.model))?.label.replace('NAI Diffusion ', '') ?? params.model
  const sampler = SAMPLERS.find((s) => s.id === params.sampler)?.label ?? params.sampler
  const uc = UC_PRESET_CHOICES.find((u) => u.id === params.ucPreset)?.label ?? ''

  const changeModel = (picked: string): void => {
    const model = withEffort(picked, effortOf(params.model))
    const familyChanged = isV5(model) !== isV5(params.model)
    update({ model, ...(familyChanged ? defaultsFor(model) : {}) })
  }

  return (
    <div className="params-list">
      <Row id="model" label="모델" summary={`${modelLabel}${hasEffort(params.model) ? ` · ${medium ? 'Medium' : 'High'}` : ''}`} {...row}>
        <select {...help('param.model')} value={pickerModel(params.model)} onChange={(e) => changeModel(e.target.value)}>
          {MODEL_CHOICES.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
        {hasEffort(params.model) && (
          <div className="segmented">
            {(['high', 'medium'] as Effort[]).map((e) => (
              <button {...help('param.effort')} key={e} className={effortOf(params.model) === e ? 'seg active' : 'seg'} onClick={() => update({ model: withEffort(params.model, e) })}>
                {e === 'high' ? 'High' : 'Medium'}
              </button>
            ))}
          </div>
        )}
        {medium && <small className="muted">Medium은 스텝 14, Euler Ancestral, UC Heavy로 고정되고 네거티브는 보내지 않습니다.</small>}
      </Row>

      <Row id="resolution" label="해상도" summary={`${params.width}×${params.height}`} {...row}>
        <ResolutionPicker width={params.width} height={params.height} onChange={(size) => update(size)} />
      </Row>

      <Row id="seed" label="시드" summary={params.seed ?? '랜덤'} {...row}>
        <div className="row">
          <input {...help('param.seed')}
            type="number"
            min={0}
            max={MAX_SEED - 1}
            placeholder="랜덤"
            value={params.seed ?? ''}
            onChange={(e) => update({ seed: e.target.value === '' ? null : Number(e.target.value) })}
          />
          <button {...help('param.seedRandom')} className="ghost" onClick={() => update({ seed: null })} disabled={params.seed === null}>
            랜덤
          </button>
        </div>
      </Row>

      <Row
        id="sampling"
        label="스텝 · 옵션"
        summary={`${medium ? 14 : params.steps}스텝 · CFG ${params.cfgScale} · ${medium ? 'Euler Ancestral' : sampler} · UC ${medium ? 'Heavy' : uc}`}
        {...row}
      >
        <div className="param-grid">
          <label {...help('param.steps')}>
            <span>스텝{medium && ' (14 고정)'}</span>
            <input type="number" min={1} max={50} disabled={medium} value={params.steps} onChange={(e) => update({ steps: Number(e.target.value) })} />
          </label>
          <label {...help('param.cfg')}>
            <span>CFG</span>
            <input type="number" min={0} max={10} step={0.1} value={params.cfgScale} onChange={(e) => update({ cfgScale: Number(e.target.value) })} />
          </label>
          <label {...help('param.rescale')}>
            <span>Rescale</span>
            <input type="number" min={0} max={1} step={0.02} disabled={medium} value={params.cfgRescale} onChange={(e) => update({ cfgRescale: Number(e.target.value) })} />
          </label>
          <label {...help('param.sampler')}>
            <span>샘플러</span>
            <select disabled={medium} value={params.sampler} onChange={(e) => update({ sampler: e.target.value })}>
              {SAMPLERS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          {caps.noiseSchedule && (
            <label {...help('param.noise')}>
              <span>노이즈 스케줄</span>
              <select value={params.noiseSchedule} onChange={(e) => update({ noiseSchedule: e.target.value })}>
                {NOISE_SCHEDULES.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label {...help('param.uc')}>
            <span>UC 프리셋</span>
            <select disabled={medium} value={params.ucPreset} onChange={(e) => update({ ucPreset: Number(e.target.value) as UcPreset })}>
              {UC_PRESET_CHOICES.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label {...help('param.quality')} className="check">
          <input type="checkbox" checked={params.qualityToggle} onChange={(e) => update({ qualityToggle: e.target.checked })} />
          <span>퀄리티 태그</span>
        </label>
        {caps.variety && (
          <label {...help('param.variety')} className="check">
            <input type="checkbox" checked={params.variety} onChange={(e) => update({ variety: e.target.checked })} />
            <span>Variety+</span>
          </label>
        )}
        {caps.transparency && (
          <label {...help('param.transparent')} className="check">
            <input type="checkbox" checked={params.transparentBackground} onChange={(e) => update({ transparentBackground: e.target.checked })} />
            <span>투명 배경</span>
          </label>
        )}
      </Row>
    </div>
  )
}
