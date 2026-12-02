import { help } from '../help/content'
import { ArrowLeftRight } from 'lucide-react'
import { fitResolution, FREE_MAX_PIXELS, RESOLUTION_PRESETS } from '@shared/nai/resolution'

interface Props {
  width: number
  height: number
  onChange: (size: { width: number; height: number }) => void
  /** Extra chip in front of the presets (scene: "베이스 따름"). */
  lead?: React.ReactNode
  /** The presets show as not chosen (scene following the base size). */
  inactive?: boolean
}

/**
 * Resolution chips (the one in use highlighted, paid sizes marked) and width / height fields with a
 * swap button between them. Shared by the parameter list and the scene settings.
 */
export function ResolutionPicker({ width, height, onChange, lead, inactive }: Props): React.JSX.Element {
  return (
    <>
      <div className="res-presets" role="radiogroup" aria-label="해상도 목록">
        {lead}
        {RESOLUTION_PRESETS.map((r) => {
          const on = !inactive && r.width === width && r.height === height
          const paid = r.width * r.height > FREE_MAX_PIXELS
          return (
            <button
              key={r.label}
              role="radio"
              aria-checked={on}
              className={on ? 'res-chip on' : 'res-chip'}
              onClick={() => onChange({ width: r.width, height: r.height })}
              title={paid ? `${r.width}×${r.height} · Opus 무료 범위(1024×1024)를 넘어 Anlas가 듭니다` : `${r.width}×${r.height}`}
            >
              <span>{r.label}</span>
              <small>
                {r.width}×{r.height}
                {paid ? ' ·유료' : ''}
              </small>
            </button>
          )
        })}
      </div>
      <div className="row res-custom">
        <input {...help('param.size')}
          type="number"
          step={64}
          value={width}
          onChange={(e) => onChange({ width: Number(e.target.value), height })}
          onBlur={() => onChange(fitResolution(width, height, 'width'))}
          aria-label="가로"
        />
        <button className="icon" onClick={() => onChange({ width: height, height: width })} title="가로·세로 바꾸기" aria-label="가로·세로 바꾸기">
          <ArrowLeftRight size={15} />
        </button>
        <input {...help('param.size')}
          type="number"
          step={64}
          value={height}
          onChange={(e) => onChange({ width, height: Number(e.target.value) })}
          onBlur={() => onChange(fitResolution(width, height, 'height'))}
          aria-label="세로"
        />
      </div>
    </>
  )
}
