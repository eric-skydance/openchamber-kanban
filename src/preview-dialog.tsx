import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { anchorLine } from './links.ts'

export type Preview = { path: string; fragment?: string; text?: string; error?: string }

export function PreviewDialog({
  doc,
  close,
  copy,
}: {
  doc: Preview
  close: () => void
  copy: (path: string) => Promise<void>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const path = useRef<HTMLInputElement>(null)
  const [feedback, setFeedback] = useState('')
  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])
  useLayoutEffect(() => {
    dialog.current?.querySelector('mark')?.scrollIntoView({ block: 'center' })
  }, [doc.text])
  const lines = doc.text?.split(/\r?\n/) ?? []
  const line = doc.text && doc.fragment ? anchorLine(doc.text, doc.fragment) : -1
  return (
    <dialog
      ref={dialog}
      class="preview"
      aria-label="Card link"
      onClick={(event) => {
        if (event.target !== event.currentTarget) return
        const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect()
        const { clientX: x, clientY: y } = event
        if (x < left || x >= right || y < top || y >= bottom) close()
      }}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
    >
      <h2>{doc.path.split('#')[0].split('/').at(-1) || 'Card link'}</h2>
      <input
        aria-label="Link destination"
        ref={path}
        readOnly
        value={doc.path}
        onFocus={(e) => e.currentTarget.select()}
      />
      {doc.error ? (
        <p role="alert">{doc.error}</p>
      ) : doc.text === undefined ? (
        <p role="status">Opening…</p>
      ) : (
        <>
          {doc.fragment && line < 0 && <p>Section not found: {doc.fragment}. Showing the full file.</p>}
          <pre tabIndex={0}>
            {line < 0 ? (
              doc.text
            ) : (
              <>
                {line > 0 && lines.slice(0, line).join('\n') + '\n'}
                <mark>{lines[line]}</mark>
                {'\n' + lines.slice(line + 1).join('\n')}
              </>
            )}
          </pre>
        </>
      )}
      <footer>
        <small role="status">{feedback}</small>
        <button
          onClick={async () => {
            try {
              await copy(doc.path)
              setFeedback('Copied')
            } catch {
              path.current?.focus()
              path.current?.select()
              setFeedback('Selected · press ⌘/Ctrl+C')
            }
          }}
        >
          Copy path
        </button>
        <button class="primary" onClick={close}>
          Close
        </button>
      </footer>
    </dialog>
  )
}
