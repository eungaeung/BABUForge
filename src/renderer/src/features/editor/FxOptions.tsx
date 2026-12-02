import { help } from '../../help/content'
import { defaultFilterParams, FILTERS, type FilterId, type FilterParam } from '@shared/image-filters'
import { defaultWarp, meshGrid, WARPS, type WarpSpec } from '@shared/image-warp'
import type { Fx } from './fx'

const FILTER_HINT: Record<FilterId, string> = {
  gray: '색을 빼고 흑백으로 만듭니다',
  sepia: '오래된 사진처럼 갈색으로 만듭니다',
  invert: '사진 필름처럼 색과 밝기를 뒤집습니다',
  temperature: '전체 색을 푸르고 차갑게, 또는 노랗고 따뜻하게 바꿉니다',
  posterize: '색의 단계를 줄여 포스터처럼 만듭니다',
  threshold: '기준 밝기를 중심으로 검은색과 흰색만 남깁니다',
  sharpen: '선과 가장자리를 또렷하게 합니다',
  blur: '그림 전체를 고르게 흐리게 합니다',
  motion: '한 방향으로 흐리게 해 움직이는 느낌을 줍니다',
  glow: '밝은 빛이 번지는 듯한 부드러운 느낌을 줍니다',
  noise: '필름 사진처럼 거친 입자를 더합니다',
  vignette: '가장자리를 어둡게 해 가운데가 눈에 띄게 합니다',
  aberration: '색을 조금씩 어긋나게 해 렌즈로 찍은 느낌을 줍니다',
  scanline: '오래된 화면처럼 가로줄을 넣습니다',
  pixelate: '네모난 칸으로 나눠 도트 그림처럼 만듭니다',
  halftone: '인쇄한 만화처럼 점으로 나타냅니다',
  edge: '가장자리만 찾아 선으로 그립니다',
  emboss: '판에 새긴 듯 울퉁불퉁하게 만듭니다'
}

function Slider({ p, value, onChange }: { p: FilterParam; value: number; onChange: (v: number) => void }): React.JSX.Element {
  return (
    <label {...help('paint.fxValue')} className="field">
      <span>
        {p.label} {value}
        {p.unit ?? ''}
      </span>
      <input type="range" min={p.min} max={p.max} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  )
}

/** Sliders of a warp. Fractions are shown as percentages. */
function WarpSliders({ spec, onChange }: { spec: WarpSpec; onChange: (s: WarpSpec) => void }): React.JSX.Element | null {
  const pct = (label: string, min: number, max: number, value: number, set: (v: number) => WarpSpec): React.JSX.Element => (
    <Slider p={{ key: label, label, min, max, def: 0, unit: '%' }} value={Math.round(value * 100)} onChange={(v) => onChange(set(v / 100))} />
  )
  switch (spec.kind) {
    case 'mesh':
      return (
        <>
          {(['cols', 'rows'] as const).map((k) => (
            <Slider
              key={k}
              p={{ key: k, label: k === 'cols' ? '가로 칸' : '세로 칸', min: 1, max: 8, def: 3 }}
              value={spec[k]}
              onChange={(v) => {
                // Another grid starts from the unmoved picture.
                const next = { ...spec, [k]: v }
                onChange({ ...next, points: meshGrid(next.cols, next.rows) })
              }}
            />
          ))}
          <small className="muted">칸 수를 바꾸면 옮긴 점이 처음으로 돌아갑니다.</small>
        </>
      )
    case 'perspective':
      return null
    case 'lens':
      return (
        <>
          <Slider p={{ key: 'amount', label: '오목 ↔ 볼록', min: -100, max: 100, def: 50 }} value={spec.amount} onChange={(amount) => onChange({ ...spec, amount })} />
          {pct('반경', 5, 150, spec.radius, (radius) => ({ ...spec, radius }))}
        </>
      )
    case 'swirl':
      return (
        <>
          <Slider p={{ key: 'angle', label: '회전', min: -720, max: 720, def: 90, unit: '°' }} value={spec.angle} onChange={(angle) => onChange({ ...spec, angle })} />
          {pct('반경', 5, 150, spec.radius, (radius) => ({ ...spec, radius }))}
        </>
      )
    case 'wave':
      return (
        <>
          <div className="segmented">
            {['가로', '세로', '둘 다'].map((label, dir) => (
              <button {...help('wave.dir')} key={label} className={spec.dir === dir ? 'seg active' : 'seg'} onClick={() => onChange({ ...spec, dir })}>
                {label}
              </button>
            ))}
          </div>
          <Slider p={{ key: 'amp', label: '높이', min: 0, max: 100, def: 20 }} value={Math.round(spec.amp * 1000)} onChange={(v) => onChange({ ...spec, amp: v / 1000 })} />
          {pct('간격', 2, 100, spec.length, (length) => ({ ...spec, length }))}
          <Slider p={{ key: 'phase', label: '위치', min: 0, max: 360, def: 0, unit: '°' }} value={spec.phase} onChange={(phase) => onChange({ ...spec, phase })} />
        </>
      )
  }
}

/** Filters and warps: pick one, set it up with a live preview, then apply or cancel. */
export function FxOptions(props: { fx: Fx | null; setFx: (fx: Fx | null) => void; onApply: () => void; busy: boolean; disabled: boolean }): React.JSX.Element {
  const { fx, setFx, onApply, busy, disabled } = props
  const filter = fx?.kind === 'filter' ? FILTERS.find((f) => f.id === fx.id) : undefined
  const groups = [...new Set(FILTERS.map((f) => f.group))]
  const actions = (
    <>
      <div className="row">
        <button {...help('paint.fxApply')} onClick={onApply} disabled={busy}>
          {busy ? '적용 중…' : '적용'}
        </button>
        <button {...help('paint.fxCancel')} className="ghost" onClick={() => setFx(null)} disabled={busy}>
          취소 (Esc)
        </button>
      </div>
      <small className="muted">고른 레이어에 적용합니다. 선택 영역이 있으면 그 안에만 적용합니다. 미리보기는 실제보다 조금 흐릴 수 있습니다.</small>
    </>
  )
  return (
    <>
      <details className="opt-group opt-fold">
        <summary {...help('paint.filters')}>필터</summary>
        {groups.map((g) => (
          <div key={g} className="fx-group">
            <small className="muted">{g}</small>
            <div className="fx-grid">
              {FILTERS.filter((f) => f.group === g).map((f) => (
                <button
                  key={f.id}
                  className={filter?.id === f.id ? 'seg active' : 'seg'}
                  aria-pressed={filter?.id === f.id}
                  title={`${f.label}\n${FILTER_HINT[f.id]}`}
                  disabled={disabled || busy}
                  onClick={() => setFx(filter?.id === f.id ? null : { kind: 'filter', id: f.id, params: defaultFilterParams(f.id) })}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
        ))}
        {fx?.kind === 'filter' && filter && (
          <div className="fx-settings">
            {filter.params.map((p) => (
              <Slider key={p.key} p={p} value={fx.params[p.key] ?? p.def} onChange={(v) => setFx({ ...fx, params: { ...fx.params, [p.key]: v } })} />
            ))}
            {actions}
          </div>
        )}
      </details>
      <details className="opt-group opt-fold">
        <summary {...help('paint.warps')}>변형</summary>
        <div className="fx-grid">
          {WARPS.map((w) => {
            const on = fx?.kind === 'warp' && fx.spec.kind === w.kind
            return (
              <button key={w.kind} className={on ? 'seg active' : 'seg'} aria-pressed={on} title={`${w.label}\n${w.hint}`} disabled={disabled || busy} onClick={() => setFx(on ? null : { kind: 'warp', spec: defaultWarp(w.kind) })}>
                {w.label}
              </button>
            )
          })}
        </div>
        {fx?.kind === 'warp' && (
          <div className="fx-settings">
            <small className="muted">{WARPS.find((w) => w.kind === fx.spec.kind)!.hint}</small>
            <WarpSliders spec={fx.spec} onChange={(spec) => setFx({ kind: 'warp', spec })} />
            <button {...help('paint.warpReset')} className="ghost" onClick={() => setFx({ kind: 'warp', spec: defaultWarp(fx.spec.kind) })} disabled={busy}>
              처음 모양으로
            </button>
            {actions}
          </div>
        )}
      </details>
    </>
  )
}
