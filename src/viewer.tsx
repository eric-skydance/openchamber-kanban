import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { JSX } from 'preact'
import type { Board, Card, Lane } from './shared.ts'
import type { Command } from './markdown.ts'
import { cardText } from './card-text.ts'
import { cardLines, type CardLink } from './links.ts'
import { Menu } from './menu.tsx'

export type Draft = {
  kind: 'add' | 'edit' | 'column' | 'rename' | 'delete' | 'archive' | 'remove'
  id: string
  text: string
  titleOnly?: boolean
}
type Props = {
  board: Board
  showArchive: boolean
  readonly: boolean
  busy: boolean
  draft?: Draft
  setDraft: (d?: Draft) => void
  save: (cmd: Command, focus?: string) => void
  conflict: boolean
  follow: (card: string, link: CardLink) => void
  jump?: { lane: string; card?: string }
}
function inline(s: string) {
  return s.split(/(\*\*[^*]+\*\*|#[\p{L}\d_/-]+|@\{[^}]+\}|\b\d{4}-\d\d-\d\d\b)/gu).map((v, i) => {
    if (!(i % 2)) return v
    if (v.startsWith('**')) return <strong>{v.slice(2, -2)}</strong>
    return <span class={v[0] === '#' ? 'tag' : 'date'}>{v}</span>
  })
}
function Text({
  card,
  disabled,
  toggle,
  follow,
}: {
  card: Card
  disabled: boolean
  toggle?: (at: number) => void
  follow?: Props['follow']
}) {
  return (
    <div class="body">
      {cardLines(card).map(({ task, indent, text: content, tokens }, i) => {
        return (
          <div style={{ paddingLeft: Math.min(5, Math.max(0, indent - 2)) * 0.55 + 'rem' }}>
            {task && (
              <input
                type="checkbox"
                aria-label={`Subtask ${i}: ${content}`}
                checked={task.checked}
                disabled={disabled}
                onChange={(e) => {
                  e.currentTarget.checked = task.checked
                  toggle?.(task.at)
                }}
              />
            )}
            {tokens.map(({ text, link, code }) =>
              code ? (
                <code>{text}</code>
              ) : link ? (
                <button
                  class="link"
                  role="link"
                  title={link.href}
                  disabled={!follow}
                  draggable
                  onDragStart={(e) => {
                    e.stopPropagation()
                    e.preventDefault()
                  }}
                  onClick={() => follow?.(card.id, link)}
                >
                  {text}
                </button>
              ) : (
                inline(text)
              ),
            )}
          </div>
        )
      })}
    </div>
  )
}
function Editor({ draft, busy, save, setDraft, conflict }: Props) {
  const d = draft!
  const area = useRef<HTMLTextAreaElement>(null)
  const [copy, setCopy] = useState('')
  const confirm = d.kind === 'delete' || d.kind === 'archive' || d.kind === 'remove'
  const cancelButton = useRef<HTMLButtonElement>(null)
  const cancel = () => {
    setDraft()
    document.getElementById(d.id)?.focus()
  }
  useLayoutEffect(() => {
    area.current?.focus()
    if (confirm) cancelButton.current?.focus()
  }, [])
  function submit() {
    const text = area.current?.value ?? d.text
    switch (d.kind) {
      case 'remove':
        save({ op: 'remove', lane: d.id })
        break
      case 'column':
        save({ op: 'column', name: text }, d.id)
        break
      case 'rename':
        save({ op: 'rename', lane: d.id, name: text }, d.id)
        break
      case 'add':
        save({ op: 'add', lane: d.id, body: text }, d.id)
        break
      case 'edit':
        save({ op: 'edit', card: d.id, body: text, draft: true })
        break
      default:
        save({ op: d.kind, card: d.id })
    }
  }
  return (
    <div
      class="editor"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && (!busy || conflict)) cancel()
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !busy) submit()
      }}
    >
      {confirm ? (
        <strong>
          {d.kind === 'remove'
            ? 'Remove this empty column?'
            : d.kind === 'delete'
              ? 'Permanently delete this card and children?'
              : 'Move this card to the in-file archive?'}
        </strong>
      ) : (
        <>
          <textarea
            aria-label="Draft"
            ref={area}
            rows={!d.titleOnly && (d.kind === 'edit' || d.kind === 'add') ? 5 : 2}
            value={d.text}
            readOnly={busy && !conflict}
            onInput={(e) => {
              d.text = e.currentTarget.value
            }}
          />
          {d.titleOnly && <small>Title only. Referenced child items are preserved.</small>}
          <small>⌘/Ctrl + Enter to save</small>
        </>
      )}
      <div class="row">
        <button class="primary" disabled={busy} onClick={submit}>
          {confirm
            ? d.kind === 'remove'
              ? 'Remove'
              : d.kind === 'archive'
                ? 'Archive'
                : 'Delete'
            : 'Save'}
        </button>
        <button ref={cancelButton} disabled={busy && !conflict} onClick={cancel}>
          {conflict ? 'Cancel & reload' : 'Cancel'}
        </button>
        {!confirm && (
          <button
            onClick={async () => {
              area.current?.select()
              try {
                await navigator.clipboard.writeText(d.text)
                setCopy('Copied')
              } catch {
                setCopy('Selected · press ⌘/Ctrl+C')
              }
            }}
          >
            Copy
          </button>
        )}
      </div>
      <small>{copy}</small>
    </div>
  )
}

function ArchiveCard({ card, props }: { card: Board['archiveCards'][number]; props: Props }) {
  const { board, save, busy, follow, readonly } = props
  const lanes = board.lanes.filter((l) => !l.issue && (!board.standard || l.name === 'Done'))
  const original = lanes.filter((l) => l.name === (board.standard ? 'Done' : card.origin))
  const [choice, setChoice] = useState('')
  const target = lanes.find((l) => l.id === choice) ?? (original.length === 1 ? original[0] : undefined)
  const incomplete = board.standard && (!card.checked || card.tasks.some((t) => !t.checked))
  return (
    <article id={card.id} tabIndex={0}>
      <div class="cardline">
        {card.checked !== null && (
          <input type="checkbox" checked={card.checked} disabled aria-label="Archived card completion" />
        )}
        <Text card={card} disabled follow={busy ? undefined : follow} />
      </div>
      <div class="row">
        {card.origin && <small>{inline(card.origin)}</small>}
        {card.ref && <small class="ref">{card.ref}</small>}
        {card.issue || incomplete ? (
          <small>{card.issue || 'Only completed cards can be restored to Done.'}</small>
        ) : (
          !readonly &&
          !board.notice && (
            <div class="row restore">
              {!board.standard && (
                <select
                  aria-label="Restore to"
                  disabled={busy}
                  value={target?.id ?? ''}
                  onChange={(e) => setChoice(e.currentTarget.value)}
                >
                  <option value="" disabled>
                    Choose a list…
                  </option>
                  {lanes.map((l) => (
                    <option value={l.id}>{l.name.replaceAll('**', '')}</option>
                  ))}
                </select>
              )}
              <button
                disabled={busy || !target}
                onClick={() => target && save({ op: 'restore', card: card.id, lane: target.id })}
              >
                {board.standard ? 'Restore to Done' : 'Restore'}
              </button>
            </div>
          )
        )}
      </div>
    </article>
  )
}

export function Viewer(props: Props) {
  const { board, readonly, busy, draft, setDraft, save } = props
  const [drop, setDrop] = useState('')
  const [expanded, setExpanded] = useState<string[]>([])
  const dragged = useRef('')
  useLayoutEffect(() => {
    const jump = props.jump
    if (!jump) return
    if (board.lanes.find((l) => l.id === jump.lane)?.collapsed) setExpanded([jump.lane])
    const frame = requestAnimationFrame(() => {
      const el = document.getElementById(jump.card ?? jump.lane)
      el?.focus()
      el?.scrollIntoView({ block: 'center', inline: 'center' })
    })
    return () => cancelAnimationFrame(frame)
  }, [props.jump])
  useLayoutEffect(() => {
    dragged.current = ''
    setDrop('')
  }, [board.revision])
  const blocked = busy || !!draft
  const read = readonly || !!board.notice
  const { lanes, standard } = board
  function begin(kind: Draft['kind'], id: string, text = '') {
    setDraft({ kind, id, text })
  }
  function action(cmd: Command, focus?: string) {
    save(cmd, focus)
  }
  function move(card: string, lane: string, before?: string) {
    if (!card || card === before || blocked || read) return
    action({ op: 'move', card, lane, ...(before ? { before } : {}) })
  }
  function zone(
    lane: Lane,
    before?: string,
  ): Pick<JSX.IntrinsicElements['section'], 'onDragOver' | 'onDrop'> {
    return {
      onDragOver: (e) => {
        if (!dragged.current || blocked || lane.issue || read) return
        e.stopPropagation()
        e.preventDefault()
        setDrop(before || lane.id)
      },
      onDrop: (e) => {
        e.preventDefault()
        e.stopPropagation()
        if (!lane.issue) move(dragged.current, lane.id, before)
        dragged.current = ''
        setDrop('')
      },
    }
  }
  function card(c: Card, l: Lane, i: number) {
    const disabled = read || blocked || !!l.issue
    const edit = () => {
      const { text, titleOnly } = cardText(c)
      setDraft({ kind: 'edit', id: c.id, text, titleOnly })
    }
    if (draft?.kind === 'edit' && draft.id === c.id)
      return (
        <article key={c.id} id={c.id} tabIndex={0}>
          <Editor {...props} />
        </article>
      )
    const up = () => move(c.id, l.id, l.cards[i - 1]?.id)
    const down = () => move(c.id, l.id, l.cards[i + 2]?.id)
    const boxLabel = !standard
      ? 'Card completion'
      : c.checked
        ? l.name === 'Done'
          ? 'Reopen in Verification'
          : 'Clear completion in this column'
        : l.name === 'Done'
          ? 'Complete in Done'
          : 'Complete and move to Done'
    return (
      <article
        key={c.id}
        id={c.id}
        tabIndex={0}
        class={drop === c.id ? 'target' : ''}
        draggable={!disabled}
        onDragStart={(e) => {
          if (disabled) {
            e.preventDefault()
            return
          }
          dragged.current = c.id
          e.dataTransfer!.setData('text/plain', c.id)
        }}
        onDragEnd={() => {
          dragged.current = ''
          setDrop('')
        }}
        {...zone(l, c.id)}
        onKeyDown={(e) => {
          if (disabled || e.target !== e.currentTarget) return
          if (e.key === 'Enter') {
            e.preventDefault()
            edit()
          }
          if (e.altKey && e.key === 'ArrowUp' && i) {
            e.preventDefault()
            up()
          }
          if (e.altKey && e.key === 'ArrowDown' && i < l.cards.length - 1) {
            e.preventDefault()
            down()
          }
        }}
      >
        <div class="cardline">
          {c.checked !== null && (
            <input
              type="checkbox"
              aria-label={boxLabel}
              title={boxLabel}
              checked={c.checked}
              disabled={disabled}
              onChange={(e) => {
                e.currentTarget.checked = !!c.checked
                action({ op: 'toggle', card: c.id })
              }}
            />
          )}
          <Text
            card={c}
            disabled={disabled}
            follow={blocked ? undefined : props.follow}
            toggle={(at) => action({ op: 'toggle', card: c.id, at })}
          />
          {!read && (
            <Menu
              label="Card actions"
              disabled={disabled}
              items={[
                { label: 'Edit', icon: '✎', hint: 'Enter', run: edit },
                {
                  label: 'Move to…',
                  icon: '⇥',
                  divider: true,
                  hint: '›',
                  choices: lanes.map((dest) => ({
                    label:
                      dest.name +
                      (dest === l ? ' · bottom' : standard && dest.name === 'Done' ? ' · complete' : ''),
                    icon: dest === l ? '↓' : '→',
                    disabled: !!dest.issue,
                    run: () => move(c.id, dest.id),
                  })),
                },
                { label: 'Move up', icon: '↑', hint: 'Alt ↑', disabled: !i, run: up },
                {
                  label: 'Move down',
                  icon: '↓',
                  hint: 'Alt ↓',
                  disabled: i === l.cards.length - 1,
                  run: down,
                },
                {
                  label: 'Archive…',
                  icon: '▤',
                  divider: true,
                  disabled:
                    !c.checked || c.tasks.some((t) => !t.checked) || (standard && l.name !== 'Done'),
                  run: () => begin('archive', c.id),
                },
                { label: 'Delete…', icon: '×', danger: true, run: () => begin('delete', c.id) },
              ]}
            />
          )}
        </div>
        {c.ref && <small class="ref">{c.ref}</small>}
        {draft?.id === c.id && <Editor {...props} />}
      </article>
    )
  }
  return (
    <>
      {readonly && <small>Companion archive · read-only</small>}
      {board.notice && <small>{board.notice}</small>}
      {props.showArchive && (
        <section id="archive" tabIndex={-1} aria-label="Archived cards">
          {!board.archived && <p class="empty">No archived cards yet.</p>}
          {board.archiveCards.map((c) => (
            <ArchiveCard key={board.revision + c.id} card={c} props={props} />
          ))}
        </section>
      )}
      <div class="lanes" hidden={props.showArchive}>
        {lanes.map((l, i) => {
          const closed = l.collapsed !== expanded.includes(l.id)
          const disabled = blocked || !!l.issue
          return (
            <section
              key={l.id}
              id={l.id}
              tabIndex={-1}
              class={`lane ${closed ? 'closed' : ''} ${drop === l.id ? 'target' : ''}`}
              {...zone(l)}
            >
              <div class="heading">
                <button
                  aria-label={`${closed ? 'Expand' : 'Collapse'} ${l.name}`}
                  disabled={blocked}
                  onClick={() => {
                    if (read || l.issue || expanded.includes(l.id))
                      setExpanded(
                        expanded.includes(l.id)
                          ? expanded.filter((id) => id !== l.id)
                          : [...expanded, l.id],
                      )
                    else action({ op: 'collapse', lane: l.id }, l.id)
                  }}
                >
                  {closed ? '›' : '⌄'}
                </button>
                <strong>{l.name}</strong>
                <span class="count">{l.cards.length}</span>
                {!read && (
                  <Menu
                    label={`Column actions ${l.name}`}
                    disabled={disabled}
                    items={[
                      { label: 'Rename', icon: '✎', run: () => begin('rename', l.id, l.name) },
                      {
                        label: 'Move left',
                        icon: '←',
                        divider: true,
                        disabled: !i,
                        run: () => action({ op: 'shift', lane: l.id, by: -1 }),
                      },
                      {
                        label: 'Move right',
                        icon: '→',
                        disabled: i === lanes.length - 1,
                        run: () => action({ op: 'shift', lane: l.id, by: 1 }),
                      },
                      {
                        label: 'Remove empty column…',
                        icon: '×',
                        danger: true,
                        divider: true,
                        disabled: !!l.cards.length,
                        run: () => begin('remove', l.id),
                      },
                    ]}
                  />
                )}
              </div>
              {l.issue && <small>{l.issue}</small>}
              {draft?.id === l.id && <Editor {...props} />}
              {!closed && (
                <>
                  <div class="stack">{l.cards.map((c, n) => card(c, l, n))}</div>
                  {!read && (!standard || l.name !== 'Done') && (
                    <button class="add" disabled={disabled} onClick={() => begin('add', l.id)}>
                      ＋ Add card
                    </button>
                  )}
                </>
              )}
            </section>
          )
        })}
        {!read && (
          <div class="new">
            {draft?.id === 'new' ? (
              <Editor {...props} />
            ) : (
              <button id="new" disabled={blocked} onClick={() => begin('column', 'new')}>
                ＋ Add column
              </button>
            )}
          </div>
        )}
      </div>
    </>
  )
}
