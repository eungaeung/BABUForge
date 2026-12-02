import { useState } from 'react'
import { hasReleaseNotes, type NoteBlock } from '@shared/release-notes'
import { api } from '../api'
import { useUpdateState } from '../features/settings/UpdateSection'

const SEEN_KEY = 'babu.notesSeen'

const BLOCKS: Record<string, NoteBlock['kind']> = { H1: 'heading', H2: 'heading', H3: 'heading', H4: 'heading', LI: 'item', P: 'text', PRE: 'text' }

/**
 * Release notes as plain text blocks. GitHub hands them over as HTML; only its text is used, and
 * the page it is parsed into never runs or loads anything.
 */
function parseNotes(html: string): NoteBlock[] {
  const out: NoteBlock[] = []
  const walk = (el: Element): void => {
    for (const child of [...el.children]) {
      const kind = BLOCKS[child.tagName]
      // A list inside an item becomes items of its own.
      const nested = [...child.children].filter((c) => c.tagName === 'UL' || c.tagName === 'OL')
      if (!kind) {
        walk(child)
        continue
      }
      const text = [...child.childNodes]
        .filter((n) => !nested.includes(n as Element))
        .map((n) => n.textContent ?? '')
        .join('')
        .replace(/\s+/g, ' ')
        .trim()
      if (text) out.push({ kind, text })
      nested.forEach(walk)
    }
  }
  const body = new DOMParser().parseFromString(html, 'text/html').body
  body.querySelectorAll('script, style').forEach((e) => e.remove())
  walk(body)
  if (!out.length && body.textContent?.trim()) out.push({ kind: 'text', text: body.textContent.trim() })
  return out
}

/** What a new version changes. */
export function ReleaseNotesDialog(props: { version: string; notes: string; ready: boolean; onClose: () => void }): React.JSX.Element {
  const blocks = parseNotes(props.notes)
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="modal release-notes" role="dialog" aria-label="업데이트 내용">
        <h3>{props.version} 버전에서 바뀐 것</h3>
        <div className="release-notes-body">
          {blocks.map((b, i) =>
            b.kind === 'heading' ? (
              <h4 key={i}>{b.text}</h4>
            ) : (
              <p key={i} className={b.kind === 'item' ? 'item' : undefined}>
                {b.text}
              </p>
            )
          )}
        </div>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="ghost" onClick={props.onClose}>
            {props.ready ? '나중에 (끌 때 설치)' : '닫기'}
          </button>
          {props.ready && <button onClick={() => void api.installUpdate()}>다시 시작해 설치</button>}
        </div>
      </div>
    </div>
  )
}

/** Shows the notes of a downloaded version, once per version. */
export function ReleaseNotesOnce(): React.JSX.Element | null {
  const u = useUpdateState()
  const [seen, setSeen] = useState(() => {
    try {
      return localStorage.getItem(SEEN_KEY)
    } catch {
      return null
    }
  })
  const version = u?.ready
  const notes = u?.available?.version === version ? u?.available?.notes : undefined
  if (!version || seen === version || !hasReleaseNotes(notes)) return null
  return (
    <ReleaseNotesDialog
      version={version}
      notes={notes}
      ready
      onClose={() => {
        setSeen(version)
        try {
          localStorage.setItem(SEEN_KEY, version)
        } catch {
          // Storage unavailable: it shows again after a restart.
        }
      }}
    />
  )
}
