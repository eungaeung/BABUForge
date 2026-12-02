import { SHORTCUTS } from '@shared/shortcuts'
import { useShortcutText } from '../shortcuts'

/** Keys that cannot be changed, listed after the ones that can. */
const FIXED: Record<string, [string, string][]> = {
  프롬프트: [['↑ ↓, Enter / Tab', '자동완성 고르기·넣기 (Esc 닫기)']],
  '편집기 › 그림': [
    ['Space+드래그, 가운데 버튼', '화면 이동'],
    ['Esc', '선택 해제 (옮기는 중이면 되돌리기), 필터·변형 미리보기 취소'],
    ['Enter, Ctrl+휠, Alt+휠', '옮긴 영역 놓기, 크기 바꾸기, 돌리기']
  ],
  '크게 보기': [
    ['휠', '이전·다음 이미지'],
    ['Esc', '닫기']
  ],
  라이브러리: [
    ['Ctrl·Shift+클릭', '여러 장 고르기'],
    ['Esc', '선택 해제']
  ]
}

const GROUPS = [...new Set(SHORTCUTS.map((s) => s.group))]

/** Lists every keyboard shortcut with its current key. */
export function ShortcutsDialog({ onClose }: { onClose: () => void }): React.JSX.Element {
  const { key } = useShortcutText()
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="shortcuts" role="dialog" aria-label="단축키">
        <div className="row spread">
          <strong>단축키</strong>
          <button className="icon" onClick={onClose} aria-label="닫기">
            ×
          </button>
        </div>
        <div className="shortcut-groups">
          {GROUPS.map((g) => (
            <section key={g}>
              <h3>{g}</h3>
              <dl>
                {SHORTCUTS.filter((s) => s.group === g).map((s) => (
                  <div key={s.id} className="shortcut-row">
                    <dt>{key(s.id) ? <kbd>{key(s.id)}</kbd> : <span className="muted">없음</span>}</dt>
                    <dd>{s.label}</dd>
                  </div>
                ))}
                {(FIXED[g] ?? []).map(([k, what]) => (
                  <div key={k} className="shortcut-row">
                    <dt>
                      <kbd>{k}</kbd>
                    </dt>
                    <dd>{what}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
        <small className="muted">설정 › 단축키에서 키를 바꿀 수 있습니다.</small>
      </div>
    </div>
  )
}
