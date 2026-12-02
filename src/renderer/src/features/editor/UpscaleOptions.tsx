import { help } from '../../help/content'
import { useEffect, useState } from 'react'
import { UPSCALE_FIT_LABEL, UPSCALE_MODELS, type EditorOptions, type EditorStatus } from '@shared/editor'
import { api } from '../../api'

/** "이 이미지로 미리보기": the middle of the chosen image, as it is and upscaled with the model. */
function ModelPreview(props: { path: string | null; model: string; scale: number; gpu: number; ready: boolean; fail: (e: unknown) => void }): React.JSX.Element {
  const [shot, setShot] = useState<{ key: string; before: string; after: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const key = `${props.path}|${props.model}|${props.scale}`
  // A preview belongs to one image and model; it goes away when either changes.
  useEffect(() => setShot((s) => (s && s.key === key ? s : null)), [key])
  return (
    <div className="field upscale-preview">
      <button
        className="ghost"
        disabled={!props.path || !props.ready || busy}
        title={props.path ? '고른 이미지 가운데 작은 부분을 이 모델로 키워 봅니다' : '입력 목록에서 이미지를 고르세요'}
        onClick={() => {
          if (!props.path) return
          setBusy(true)
          api
            .upscalePreview(props.path, { model: props.model, scale: props.scale, gpu: props.gpu })
            .then((r) => setShot({ key, ...r }), props.fail)
            .finally(() => setBusy(false))
        }}
      >
        {busy ? '미리보기 만드는 중…' : '이 이미지로 미리보기'}
      </button>
      {shot && (
        <div className="upscale-compare">
          <figure>
            <img src={shot.before} alt="" />
            <figcaption>그대로 늘림</figcaption>
          </figure>
          <figure>
            <img src={shot.after} alt="" />
            <figcaption>이 모델</figcaption>
          </figure>
        </div>
      )}
    </div>
  )
}

/** Left-wing settings of the upscale mode: engine download, model, scale, GPU, tiles. */
export function UpscaleOptions(props: {
  opts: EditorOptions
  set: (patch: Partial<EditorOptions>) => void
  status: EditorStatus | null
  model: (typeof UPSCALE_MODELS)[number]
  scale: number
  modelReady: boolean
  fail: (e: unknown) => void
  /** Image chosen in the input list, for the model preview. */
  previewPath?: string | null
}): React.JSX.Element {
  const { opts, set, status, model, scale, modelReady, fail } = props
  const engine = status?.engine
  return (
    <section className="opt-group">
      <h3>업스케일</h3>
      {engine && !engine.platformOk ? (
        <p className="note">업스케일 엔진은 Windows 전용입니다.</p>
      ) : !engine?.installed ? (
        <>
          <p className="note">Real-ESRGAN ncnn-vulkan(BSD-3)을 공식 배포처에서 한 번 내려받습니다 (약 45MB). Vulkan을 지원하는 GPU가 필요합니다.</p>
          <button {...help('up.engine')} onClick={() => api.installEngine().catch(fail)} disabled={engine?.installing}>
            {engine?.installing ? `받는 중… ${engine.installProgress ?? 0}%` : '업스케일 엔진 받기'}
          </button>
          {engine?.installing && (
            <div className="progress">
              <span style={{ width: `${engine.installProgress ?? 0}%` }} />
            </div>
          )}
          {engine?.installError && <small className="error-text">{engine.installError}</small>}
        </>
      ) : (
        <>
          <label {...help('up.model')} className="field">
            <span>알고리즘</span>
            <select value={model.id} onChange={(e) => set({ model: e.target.value as EditorOptions['model'] })}>
              <optgroup label="Real-ESRGAN (기본 포함)">
                {UPSCALE_MODELS.filter((m) => !m.extra).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Upscayl 모델 (받아서 사용)">
                {UPSCALE_MODELS.filter((m) => m.extra).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                    {status?.models.includes(m.id) ? '' : ` · 받기 필요 ${m.extra!.mb}MB`}
                  </option>
                ))}
              </optgroup>
            </select>
            <small className="muted">
              <span className={`fit-chip fit-${model.fit}`}>{UPSCALE_FIT_LABEL[model.fit]}</span> {model.note}
            </small>
          </label>
          <ModelPreview path={props.previewPath ?? null} model={model.id} scale={scale} gpu={opts.gpu} ready={modelReady} fail={fail} />
          {model.extra && (
            <div className="field">
              <small className="muted">
                라이선스: {model.extra.license}. 앱에 포함되지 않고, 누르면 Upscayl 저장소에서 받습니다.
              </small>
              {!modelReady &&
                (status?.modelDownload?.id === model.id && !status.modelDownload.error ? (
                  <div className="progress">
                    <span style={{ width: `${status.modelDownload.progress}%` }} />
                  </div>
                ) : (
                  <button {...help('up.download')} onClick={() => api.installUpscaleModel(model.id).catch(fail)} disabled={!engine?.installed || (!!status?.modelDownload && !status.modelDownload.error)}>
                    {model.label} 받기 ({model.extra.mb}MB)
                  </button>
                ))}
              {status?.modelDownload?.id === model.id && status.modelDownload.error && <small className="error-text">{status.modelDownload.error}</small>}
            </div>
          )}
          <div className="field">
            <span>출력 크기</span>
            <div className="segmented">
              {model.scales.map((s) => (
                <button {...help('up.scale')} key={s} className={scale === s ? 'seg active' : 'seg'} onClick={() => set({ scale: s })}>
                  {s}배
                </button>
              ))}
            </div>
          </div>
          <label {...help('up.gpu')} className="field">
            <span>GPU</span>
            <div className="row">
              <select value={opts.gpu} onChange={(e) => set({ gpu: Number(e.target.value) })}>
                <option value={-1}>자동</option>
                {(status?.gpus ?? []).map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.id}: {g.name}
                  </option>
                ))}
              </select>
              <button className="ghost" onClick={() => api.probeGpus().catch(fail)} title="GPU 목록 다시 찾기">
                ↻
              </button>
            </div>
          </label>
          <label {...help('up.tile')} className="field">
            <span>타일 크기 (0 = 자동, GPU 메모리가 부족하면 줄이기)</span>
            <input type="number" min={0} step={32} value={opts.tile} onChange={(e) => set({ tile: Number(e.target.value) })} />
          </label>
          <label {...help('up.tta')} className="check">
            <input type="checkbox" checked={opts.tta} onChange={(e) => set({ tta: e.target.checked })} />
            <span>TTA 모드 (약 8배 느림, 조금 더 깔끔)</span>
          </label>
        </>
      )}
    </section>
  )
}
