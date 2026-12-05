import { help } from '../../help/content'
import type { EditorStatus, FormatChoice } from '@shared/editor'
import { api } from '../../api'

/** Left-wing settings of background removal: the model download and what to expect. */
export function RembgOptions(props: { status: EditorStatus | null; format: FormatChoice; fail: (e: unknown) => void }): React.JSX.Element {
  const r = props.status?.rembg
  return (
    <section className="opt-group">
      <h3>배경 제거</h3>
      {!r?.installed ? (
        <>
          <p className="note">
            애니메이션 그림용 배경 제거 모델(SkyTNT ISNet, Apache-2.0)을 한 번 내려받습니다 (약 176MB). 이 PC에서만 돌아가고 이미지를 밖으로
            보내지 않습니다.
          </p>
          <button {...help('rembg.install')} onClick={() => api.installRembg().catch(props.fail)} disabled={r?.installing}>
            {r?.installing ? `받는 중… ${r.progress ?? 0}%` : '배경 제거 모델 받기'}
          </button>
          {r?.error && <small className="error-text">{r.error}</small>}
        </>
      ) : (
        <>
          <p className="note">
            인물을 남기고 배경을 투명하게 만듭니다. 그림체 이미지에 맞춘 모델이라 실사 사진은 결과가 고르지 않을 수 있습니다.
            {r.device === 'gpu' ? ' 그래픽카드로 처리합니다.' : r.device === 'cpu' ? ' CPU로 처리합니다 (한 장에 몇 초).' : ''}
          </p>
          {props.format === 'jpeg' && <small className="muted">JPEG는 투명도를 담지 못해 PNG로 저장합니다.</small>}
          {props.format === 'original' && <small className="muted">원본이 JPEG면 PNG로 저장합니다.</small>}
        </>
      )}
    </section>
  )
}
