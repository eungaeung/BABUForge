import { useState } from 'react'

/** Small dialog that asks for a name (new folder, rename). Enter confirms, Esc cancels. */
export function NameDialog(props: { title: string; initial?: string; confirmLabel?: string; onConfirm: (name: string) => void; onClose: () => void }): React.JSX.Element {
  const [name, setName] = useState(props.initial ?? '')
  const ok = (): void => {
    if (name.trim()) props.onConfirm(name.trim())
  }
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="name-dialog" role="dialog" aria-label={props.title}>
        <strong>{props.title}</strong>
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onFocus={(e) => {
            // Select the name without the extension.
            const dot = e.currentTarget.value.lastIndexOf('.')
            e.currentTarget.setSelectionRange(0, dot > 0 ? dot : e.currentTarget.value.length)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') ok()
            if (e.key === 'Escape') props.onClose()
          }}
        />
        <div className="row spread">
          <span />
          <div className="row">
            <button className="ghost" onClick={props.onClose}>
              취소
            </button>
            <button onClick={ok} disabled={!name.trim()}>
              {props.confirmLabel ?? '확인'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
