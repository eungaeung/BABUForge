import { help } from '../../help/content'
import { useRef, useState } from 'react'
import { Droplet, Eraser, Grid3x3, Lasso, Move, PaintBucket, PenTool, Pencil, Pipette, SprayCan, SquareDashed, Type, type LucideIcon } from 'lucide-react'
import { DEFAULT_TEXT, HARDNESS, hardnessOf, NO_ADJUST, type Adjust, type BrushSettings, type PaintTool, type TextSpec } from './paint'
import { useFonts } from './fonts'
import { useLocal } from '../../hooks/useLocal'
import { useShortcutText } from '../../shortcuts'

interface BrushPreset {
  name: string
  tool?: PaintTool
  size: number
  opacity: number
  color: string
  hardness: number
}

export const PAINT_TOOLS: { id: PaintTool; label: string; icon: LucideIcon; hint: string }[] = [
  { id: 'pen', label: 'G펜', icon: PenTool, hint: '단단한 선. 펜 압력으로 굵기 변화' },
  { id: 'pencil', label: '연필', icon: Pencil, hint: '거친 질감의 얇은 선' },
  { id: 'airbrush', label: '에어브러시', icon: SprayCan, hint: '부드럽게 겹쳐 칠해짐' },
  { id: 'eraser', label: '지우개', icon: Eraser, hint: '칠한 곳을 원본으로 되돌림' },
  { id: 'mosaic', label: '모자이크', icon: Grid3x3, hint: '문지른 곳을 모자이크' },
  { id: 'blur', label: '블러', icon: Droplet, hint: '문지른 곳을 흐리게' },
  { id: 'fill', label: '채우기', icon: PaintBucket, hint: '누른 곳과 이어진 비슷한 색 영역을 채움 (보이는 그림 기준)' },
  { id: 'rect', label: '사각형 선택', icon: SquareDashed, hint: '드래그로 사각형 영역 선택 (Shift 정사각형). 선택하면 그 안에만 칠해짐 (Esc 해제)' },
  { id: 'lasso', label: '올가미', icon: Lasso, hint: '드래그로 영역 선택. 선택하면 그 안에만 칠해짐 (Esc 해제)' },
  { id: 'move', label: '이동', icon: Move, hint: '선택 영역(없으면 레이어 전체)을 끌어서 옮김. Ctrl+휠 크기, Alt+휠이나 둥근 손잡이로 회전, 위쪽 막대에서 뒤집기. Enter 놓기, Esc 되돌리기' },
  { id: 'text', label: '문자', icon: Type, hint: '누른 곳에 글자 넣기 (새 레이어). 넣은 글자를 다시 누르면 고칠 수 있음' },
  { id: 'picker', label: '스포이드', icon: Pipette, hint: '누른 곳의 색을 가져옴' }
]

/** Name, shortcut and what the chosen tool does, under the tool buttons. */
function ToolHint({ tool }: { tool: PaintTool }): React.JSX.Element | null {
  const keys = useShortcutText()
  const t = PAINT_TOOLS.find((x) => x.id === tool)
  if (!t) return null
  return (
    <small className="muted">
      <strong className="tool-name">
        {keys.title(t.label, `tool.${t.id}`)}
      </strong>{' '}
      {t.hint}
    </small>
  )
}

/** Color input with the colors used lately next to it. */
function ColorField(props: { label: string; value: string; recent: string[]; onChange: (color: string) => void }): React.JSX.Element {
  return (
    <div className="field">
      <label {...help('paint.color')} className="field">
        <span>{props.label}</span>
        <input type="color" value={props.value} onChange={(e) => props.onChange(e.target.value)} />
      </label>
      {props.recent.length > 0 && (
        <div className="recent-colors" role="group" aria-label="최근 쓴 색">
          {props.recent.map((c) => (
            <button key={c} className={c === props.value ? 'on' : ''} style={{ background: c }} title={`최근 쓴 색 ${c}`} aria-label={c} onClick={() => props.onChange(c)} />
          ))}
        </div>
      )}
    </div>
  )
}

/** Tool buttons in a column along the left edge of the canvas. */
export function PaintToolbar(props: { tool: PaintTool; setTool: (t: PaintTool) => void; disabled: boolean }): React.JSX.Element {
  const keys = useShortcutText()
  return (
    <div className="paint-tools" role="toolbar" aria-label="그림 도구" aria-orientation="vertical">
      {PAINT_TOOLS.map((t) => (
        <button
          key={t.id}
          className={props.tool === t.id ? 'seg tool-btn active' : 'seg tool-btn'}
          title={`${keys.title(t.label, `tool.${t.id}`)}\n${t.hint}`}
          aria-label={t.label}
          aria-pressed={props.tool === t.id}
          disabled={props.disabled}
          onClick={() => props.setTool(t.id)}
        >
          <t.icon size={18} aria-hidden />
        </button>
      ))}
    </div>
  )
}

type TextStyle = Omit<TextSpec, 'text' | 'x' | 'y'>

/** Left-wing settings of the paint mode: tools, brush, fill / selection, text and color adjustment. */
export function PaintOptions(props: {
  tool: PaintTool
  setTool: (t: PaintTool) => void
  brush: BrushSettings
  setB: (patch: Partial<BrushSettings>) => void
  textStyle: TextStyle
  setTextStyle: (fn: (t: TextStyle) => TextStyle) => void
  adjust: Adjust | null
  setAdjust: (a: Adjust | null) => void
  onBake: (a: Adjust) => void
  /** Colors used lately, newest first. */
  recent: string[]
  children?: React.ReactNode
}): React.JSX.Element {
  const { tool, setTool, brush, setB, textStyle, setTextStyle, adjust, setAdjust, onBake, recent } = props
  // Loaded as soon as painting starts: text layers may need an added font.
  const { fonts, addFont, removeFont } = useFonts(true)
  const fontFile = useRef<HTMLInputElement>(null)
  const ownFont = fonts.find((f) => f.value === textStyle.font)?.file
  const hard = HARDNESS[tool]
  const [presets, setPresets] = useLocal<{ list: BrushPreset[] }>('babu.editor.brushPresets', { list: [] })
  const [presetName, setPresetName] = useState('')
  return (
    <>
      <section className="opt-group">
        <ToolHint tool={tool} />
      </section>
      {tool !== 'text' && tool !== 'picker' && tool !== 'rect' && tool !== 'lasso' && tool !== 'fill' && tool !== 'move' && (
        <section className="opt-group">
          <h3>브러시</h3>
          <label {...help('paint.size')} className="field">
            <span>크기 {brush.size}px</span>
            <input type="range" min={1} max={300} value={brush.size} onChange={(e) => setB({ size: Number(e.target.value) })} />
          </label>
          <label {...help('paint.opacity')} className="field">
            <span>불투명도 {Math.round(brush.opacity * 100)}%</span>
            <input type="range" min={5} max={100} value={Math.round(brush.opacity * 100)} onChange={(e) => setB({ opacity: Number(e.target.value) / 100 })} />
          </label>
          {hard && (
            <label {...help('paint.hardness')} className="field">
              <span>
                경도 {hardnessOf(brush, tool)}
                <small className="muted"> · {hard.hint}</small>
              </span>
              <input type="range" min={0} max={100} value={hardnessOf(brush, tool)} onChange={(e) => setB({ [hard.key]: Number(e.target.value) })} />
            </label>
          )}
          {hard && <ColorField label="색" value={brush.color} recent={recent} onChange={(color) => setB({ color })} />}
          {tool === 'mosaic' && (
            <label {...help('paint.block')} className="field">
              <span>모자이크 칸 {brush.block}px</span>
              <input type="range" min={4} max={64} value={brush.block} onChange={(e) => setB({ block: Number(e.target.value) })} />
            </label>
          )}
          {tool === 'blur' && (
            <label {...help('paint.blur')} className="field">
              <span>흐림 정도 {brush.blur}px</span>
              <input type="range" min={2} max={40} value={brush.blur} onChange={(e) => setB({ blur: Number(e.target.value) })} />
            </label>
          )}
          <label {...help('paint.pressure')} className="check">
            <input type="checkbox" checked={brush.pressure} onChange={(e) => setB({ pressure: e.target.checked })} />
            <span>펜 압력으로 굵기 조절 (태블릿)</span>
          </label>
          <div className="brush-presets">
            <span className="muted">브러시 프리셋</span>
            <div className="row wrap">
              {presets.list.map((p, i) => (
                <span key={i} className="preset-chip">
                  <button
                    className="ghost small-btn"
                    title={`${p.size}px · ${Math.round(p.opacity * 100)}% · 경도 ${p.hardness}`}
                    onClick={() => {
                      // Each brush keeps its own hardness; presets without a tool are from the pen.
                      setB({ size: p.size, opacity: p.opacity, color: p.color, [HARDNESS[p.tool ?? 'pen']?.key ?? 'hardness']: p.hardness })
                      if (p.tool) setTool(p.tool)
                    }}
                  >
                    <span className="swatch" style={{ background: p.color }} /> {p.name}
                  </button>
                  <button {...help('paint.presetRemove')} className="icon" aria-label="프리셋 삭제" onClick={() => setPresets((x) => ({ list: x.list.filter((_, j) => j !== i) }))}>
                    ×
                  </button>
                </span>
              ))}
            </div>
            <div className="row">
              <input {...help('paint.presetName')} value={presetName} placeholder="지금 브러시를 저장할 이름" onChange={(e) => setPresetName(e.target.value)} />
              <button {...help('paint.presetName')}
                className="ghost small-btn"
                onClick={() => {
                  const name = presetName.trim() || `${brush.size}px`
                  setPresets((x) => ({ list: [...x.list, { name, tool, size: brush.size, opacity: brush.opacity, color: brush.color, hardness: hardnessOf(brush, tool) }].slice(-20) }))
                  setPresetName('')
                }}
              >
                저장
              </button>
            </div>
          </div>
        </section>
      )}
      {(tool === 'fill' || tool === 'rect' || tool === 'lasso') && (
        <section className="opt-group">
          <h3>{tool === 'fill' ? '채우기' : '선택 영역'}</h3>
          <ColorField label="색" value={brush.color} recent={recent} onChange={(color) => setB({ color })} />
          <label {...help('paint.opacity')} className="field">
            <span>불투명도 {Math.round(brush.opacity * 100)}%</span>
            <input type="range" min={5} max={100} value={Math.round(brush.opacity * 100)} onChange={(e) => setB({ opacity: Number(e.target.value) / 100 })} />
          </label>
          {tool === 'fill' && (
            <label {...help('paint.tolerance')} className="field">
              <span>허용 범위 {brush.tolerance}</span>
              <input type="range" min={0} max={128} value={brush.tolerance} onChange={(e) => setB({ tolerance: Number(e.target.value) })} />
            </label>
          )}
          <small className="muted">
            {tool === 'fill'
              ? '허용 범위가 클수록 더 다른 색까지 채웁니다. 선택 영역이 있으면 그 안에만 채웁니다.'
              : '선택하면 위에 뜨는 막대에서 채우기·지우기·반전·해제를 고릅니다.'}
          </small>
        </section>
      )}
      {tool === 'text' && (
        <section className="opt-group">
          <h3>문자</h3>
          <label {...help('text.font')} className="field">
            <span>글꼴</span>
            <select value={textStyle.font} onChange={(e) => setTextStyle((t) => ({ ...t, font: e.target.value }))}>
              {!fonts.some((f) => f.value === textStyle.font) && <option value={textStyle.font}>{textStyle.font}</option>}
              {fonts.map((f) => (
                <option key={f.value} value={f.value} style={{ fontFamily: f.value }}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>
          <div className="row wrap">
            <button className="ghost small-btn" onClick={() => fontFile.current?.click()} title="글꼴 파일을 앱에 넣어 두고 씁니다 (TTF, OTF, WOFF, WOFF2)">
              글꼴 불러오기…
            </button>
            {ownFont && (
              <button
                className="ghost small-btn"
                title="앱에 넣어 둔 이 글꼴을 지웁니다. 이 글꼴로 이미 넣은 글자는 다시 고치면 다른 글꼴로 바뀝니다"
                onClick={() =>
                  void removeFont(ownFont).then(() => setTextStyle((t) => ({ ...t, font: DEFAULT_TEXT.font })))
                }
              >
                이 글꼴 지우기
              </button>
            )}
            <input
              ref={fontFile}
              type="file"
              accept=".ttf,.otf,.woff,.woff2"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) void addFont(f).then((font) => font && setTextStyle((t) => ({ ...t, font: font.value })))
              }}
            />
          </div>
          <div className="row">
            <label {...help('text.bold')} className="check">
              <input type="checkbox" checked={textStyle.bold} onChange={(e) => setTextStyle((t) => ({ ...t, bold: e.target.checked }))} />
              <span style={{ fontWeight: 700 }}>굵게</span>
            </label>
            <label {...help('text.italic')} className="check">
              <input type="checkbox" checked={textStyle.italic} onChange={(e) => setTextStyle((t) => ({ ...t, italic: e.target.checked }))} />
              <span style={{ fontStyle: 'italic' }}>기울임</span>
            </label>
          </div>
          <label {...help('text.spacing')} className="field">
            <span>자간 {textStyle.spacing}px</span>
            <input type="range" min={-20} max={80} value={textStyle.spacing} onChange={(e) => setTextStyle((t) => ({ ...t, spacing: Number(e.target.value) }))} />
          </label>
          <label {...help('text.rotation')} className="field">
            <span>회전 {textStyle.rotation}°</span>
            <input type="range" min={-180} max={180} value={textStyle.rotation} onChange={(e) => setTextStyle((t) => ({ ...t, rotation: Number(e.target.value) }))} />
          </label>
          <label {...help('text.size')} className="field">
            <span>크기 {textStyle.size}px</span>
            <input type="range" min={10} max={300} value={textStyle.size} onChange={(e) => setTextStyle((t) => ({ ...t, size: Number(e.target.value) }))} />
          </label>
          <ColorField label="글자색" value={textStyle.color} recent={recent} onChange={(color) => setTextStyle((t) => ({ ...t, color }))} />
          <label {...help('text.outlineColor')} className="field">
            <span>테두리</span>
            <input
              type="color"
              value={textStyle.outline ?? '#000000'}
              disabled={textStyle.outline === null}
              onChange={(e) => setTextStyle((t) => ({ ...t, outline: e.target.value }))}
            />
          </label>
          <label {...help('text.outline')} className="check">
            <input type="checkbox" checked={textStyle.outline !== null} onChange={(e) => setTextStyle((t) => ({ ...t, outline: e.target.checked ? '#000000' : null }))} />
            <span>테두리 넣기</span>
          </label>
          <label {...help('text.vertical')} className="check">
            <input type="checkbox" checked={textStyle.vertical} onChange={(e) => setTextStyle((t) => ({ ...t, vertical: e.target.checked }))} />
            <span>세로쓰기</span>
          </label>
        </section>
      )}
      {props.children}
      <details className="opt-group opt-fold">
        <summary {...help('paint.adjust')}>색 조정 (모든 레이어)</summary>
        {(['brightness', 'contrast', 'saturation', 'hue'] as const).map((k) => {
          const a = adjust ?? NO_ADJUST
          const label = { brightness: '밝기', contrast: '대비', saturation: '채도', hue: '색상' }[k]
          return (
            <label {...help(`paint.${k}`)} key={k} className="field">
              <span>
                {label} {k === 'hue' ? `${a.hue}°` : `${a[k]}%`}
              </span>
              <input
                type="range"
                min={k === 'hue' ? -180 : 0}
                max={k === 'hue' ? 180 : 200}
                value={a[k]}
                onChange={(e) => setAdjust({ ...a, [k]: Number(e.target.value) })}
              />
            </label>
          )
        })}
        <div className="row">
          <button {...help('paint.adjustApply')}
            onClick={() => {
              if (adjust) onBake(adjust)
              setAdjust(null)
            }}
            disabled={!adjust}
          >
            적용
          </button>
          <button {...help('paint.adjustCancel')} className="ghost" onClick={() => setAdjust(null)} disabled={!adjust}>
            취소
          </button>
        </div>
      </details>
    </>
  )
}
