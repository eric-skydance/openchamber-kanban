import { connectHost, type JsonValue, type GuestProject } from '@openchamber/sdk'
import { applyHostReady, mountButton, type ButtonProps } from '@openchamber/sdk/ui'
import { render, type ComponentChildren } from 'preact'
import { useLayoutEffect, useRef } from 'preact/hooks'
import {
  archive,
  columns,
  defaults,
  filename,
  key,
  primaries,
  suggested,
  type Board,
  type Entry,
  type Scan,
} from './shared.ts'
import { Viewer, type Draft } from './viewer.tsx'
import { Menu } from './menu.tsx'
import { destination as resolveLink, slug, webUrl, type CardLink } from './links.ts'
import { PreviewDialog, type Preview } from './preview-dialog.tsx'
import { ProjectTabs } from './tabs.tsx'
import type { Command } from './markdown.ts'

const host = connectHost()
const main = document.querySelector('main')!
let entries: Entry[] = [],
  project: Entry | undefined,
  name = '',
  board: Board | undefined
let active: string | null = null,
  preferred = '',
  last = '',
  choices: Record<string, string> = {},
  tabOrder: string[] = [],
  names = defaults
let saving = false,
  scanning = false,
  loading = false,
  first = true,
  started = false,
  checking = false
let status = '',
  error = '',
  configPath = '',
  hint = '',
  conflict = false
let generation = 0,
  scanId = 0
let modal: '' | 'access' | 'create' | 'defaults' = ''
let destination: Entry | undefined,
  newName = '',
  newColumns: string[] = [],
  modalError = ''
let draft: Draft | undefined
let preview: Preview | undefined
let jump: { lane: string; card?: string } | undefined
let showArchive = false
const locked = () => saving || !!draft
const target = () => ({
  id: project!.id,
  directory: project!.directory,
  binding: project!.binding!,
  name,
})
const available = () => entries.filter((p) => p.binding)
function tabs() {
  const rank = new Map(tabOrder.map((id, i) => [id, i]))
  const position = (p: Entry) => rank.get(key(p)) ?? rank.size
  return entries.filter((p) => p.files?.length).sort((a, b) => position(a) - position(b))
}
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
function Button(props: ButtonProps) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const handle = mountButton(ref.current!, { size: 'sm', ...props })
    return () => handle.dispose()
  }, [props.label, props.disabled, props.onClick])
  return <span ref={ref} />
}
async function rpc<T>(path: string, body: JsonValue = {}) {
  if (JSON.stringify(body).length > 64000) throw Error('Request exceeds host limit. Shorten your edit.')
  const result = await host.serviceRequest({ method: 'POST', path, body: JSON.stringify(body) })
  const parsed = JSON.parse(result.body)
  if (result.status !== 200) throw Error(parsed.error || `Service returned ${result.status}`)
  return parsed as T
}
async function pooled<T, U>(items: T[], work: (item: T) => Promise<U>) {
  const out: U[] = []
  let i = 0
  await Promise.all(
    Array.from({ length: Math.min(3, items.length) }, async () => {
      while (i < items.length) {
        const n = i++
        out[n] = await work(items[n])
      }
    }),
  )
  return out
}
let pending = Promise.resolve()
function remember() {
  if (!project) return
  last = key(project)
  choices[last] = name
  const value = { last, choices: { ...choices }, tabOrder }
  pending = pending
    .then(() => host.storage.set('selection', value))
    .catch((e) => {
      hint = `Tab preferences not saved: ${message(e)}`
      draw()
    })
}
async function follow(card: string, link: CardLink) {
  if (!project || !board || locked() || scanning || loading) return
  const url = webUrl(link.href)
  if (url) {
    try {
      await host.openUrl(url)
    } catch (e) {
      error = `Could not open link: ${message(e)}`
      draw()
    }
    return
  }
  const dest = resolveLink(link, project, name, entries)
  if (dest?.project.files?.includes(dest.path)) {
    select(dest.project, dest.path, dest.fragment)
    return
  }
  if (!dest?.project.binding) {
    preview = { path: link.href, error: 'No accessible project matches this link.' }
    draw()
    return
  }
  const doc: Preview = {
    path: `${dest.project.directory}/${dest.path}` + (dest.fragment ? `#${dest.fragment}` : ''),
    fragment: dest.fragment,
  }
  preview = doc
  draw()
  try {
    const result = await rpc<{ text: string }>('/preview', {
      ...target(),
      revision: board.revision,
      card,
      ...link,
      destinationBinding: dest.project.binding,
    })
    doc.text = result.text
  } catch (e) {
    doc.error = message(e)
  }
  if (preview === doc) draw()
}
function select(p: Entry, file?: string, fragment?: string) {
  if (locked()) return
  project = p
  name = file ?? (p.files!.includes(choices[key(p)]) ? choices[key(p)] : p.files![0])
  remember()
  void load(false, fragment)
}
async function load(keep: boolean, fragment?: string) {
  const id = ++generation
  jump = undefined
  if (!keep) {
    showArchive = false
    board = undefined
    conflict = false
  }
  error = ''
  loading = true
  status = 'Loading…'
  draw()
  try {
    const current = await rpc<Board>('/read', target())
    if (id !== generation) return
    if (draft && current.revision !== board?.revision) {
      conflict = true
      status = ''
      error = 'The board changed. Copy your draft, then cancel and reload.'
    } else {
      status = keep && board?.revision !== current.revision ? 'Reloaded from disk' : 'Up to date'
      board = current
      conflict = false
      if (fragment) {
        const ref = fragment.startsWith('^')
        const matches = [
          ...current.lanes,
          { id: 'archive', name: 'Archive', cards: current.archiveCards },
        ].flatMap((l) =>
          ref
            ? l.cards.filter((c) => c.ref === fragment).map((c) => ({ lane: l.id, card: c.id }))
            : slug(l.name) === slug(fragment)
              ? [{ lane: l.id }]
              : [],
        )
        if (matches.length === 1) {
          jump = matches[0]
          showArchive = jump.lane === 'archive'
        } else error = `No unique card or column matches ${fragment}.`
      }
    }
  } catch (e) {
    if (id !== generation) return
    if (!draft) board = undefined
    conflict = true
    error = message(e)
    status = ''
  } finally {
    if (id === generation) {
      loading = false
      draw()
    }
  }
}
async function check() {
  if (checking || loading || scanning || saving || !board || conflict || document.hidden) return
  checking = true
  const id = generation
  try {
    const result = await rpc<{ revision: string }>('/revision', target())
    if (id === generation && result.revision !== board?.revision) await load(true)
  } catch (e) {
    if (id === generation) {
      error = message(e)
      conflict = true
      draw()
    }
  } finally {
    checking = false
  }
}
async function refresh() {
  if (saving) return
  const serial = ++scanId
  scanning = true
  draw()
  try {
    const snapshot = await host.listProjects()
    if (snapshot.state !== 'ready') throw Error(`Project registry ${snapshot.state}. Try Refresh.`)
    const setup = await rpc<{ path: string }>('/setup')
    let incomplete = false
    const trees = await pooled(snapshot.projects, async (p) => {
      try {
        const result = await host.listWorktrees(p.id)
        if (result.state !== 'ready') incomplete = true
        return result.worktrees
      } catch {
        incomplete = true
        return []
      }
    })
    const roots = primaries(snapshot.projects, trees, active)
    const next = await pooled(roots.projects, async (p) => {
      try {
        return { ...p, ...(await rpc<Scan>('/scan', pair(p))) }
      } catch (e) {
        return { ...p, error: message(e) }
      }
    })
    if (serial !== scanId) return
    if (incomplete)
      hint = 'Some worktree metadata is unavailable. Verify primary paths in Project access.'
    else if (hint.startsWith('Some worktree')) hint = ''
    entries = next
    configPath = setup.path
    preferred = roots.preferred || ''
    const current = tabs().find(
      (p) =>
        project && key(p) === key(project) && p.files!.includes(name) && p.binding === project.binding,
    )
    if (current) {
      project = current
      await load(true)
    } else if (draft) {
      conflict = true
      error = 'Board inaccessible or changed. Copy the draft before cancelling.'
    } else {
      ++generation
      project = undefined
      board = undefined
      name = ''
      error = ''
      status = ''
      loading = false
      conflict = false
      const choice =
        (first && tabs().find((p) => p.directory === preferred)) ||
        tabs().find((p) => key(p) === last) ||
        tabs()[0]
      if (choice) select(choice)
    }
    if (tabs().length) first = false
  } catch (e) {
    if (serial === scanId) {
      error = message(e)
      conflict = true
      status = ''
    }
  } finally {
    if (serial === scanId) {
      scanning = false
      draw()
    }
  }
}
function pair({ id, directory }: GuestProject) {
  return { id, directory }
}
function setDraft(value?: Draft) {
  draft = value
  draw()
  if (!draft && conflict) void refresh()
}
async function save(command: Command, focus?: string) {
  if (!board || saving || loading || scanning || conflict) return
  const previous = document.activeElement as HTMLElement | null
  const id = ++generation
  saving = true
  error = ''
  status = 'Saving…'
  draw()
  try {
    const result = await rpc<Board & { focus?: string }>('/edit', {
      ...target(),
      revision: board.revision,
      command,
    })
    if (id !== generation) return
    if ('card' in command) focus = result.focus
    if (command.op === 'restore') showArchive = false
    jump = undefined
    board = result
    draft = undefined
    status = 'Saved'
  } catch (e) {
    error = message(e)
    status = ''
    if (/conflict|changed|disappeared|no longer|request failed/i.test(error)) conflict = true
  } finally {
    saving = false
    draw()
    if (error && previous?.isConnected) previous.focus({ preventScroll: true })
    if (!draft) {
      const next = focus && document.getElementById(focus)
      if (next) next.focus()
      else if (!main.contains(document.activeElement))
        main.querySelector<HTMLElement>('#current-board')?.focus()
    }
  }
}
function open(type: typeof modal) {
  modal = type
  modalError = ''
  if (type === 'create') {
    destination =
      available().find((p) => p.id === project?.id) ??
      available().find((p) => p.directory === preferred) ??
      available()[0]
    newName = destination ? suggested(destination) : ''
  }
  newColumns = [...names]
  draw()
}
async function submit() {
  if (saving) return
  const creating = modal === 'create'
  saving = true
  modalError = ''
  draw()
  try {
    if (modal === 'defaults') {
      const list = columns(newColumns)
      await host.storage.set('columns', list)
      names = list
      status = 'Defaults saved'
    } else if (destination) {
      const p = destination,
        file = filename(newName)
      if (archive(file)) throw Error('The _done.md suffix is reserved for read-only archives.')
      const result = await rpc<Board>('/create', {
        ...pair(p),
        binding: p.binding!,
        name: file,
        title: p.name,
        columns: names,
      })
      ++generation
      project = p
      name = file
      board = result
      showArchive = false
      jump = undefined
      loading = false
      conflict = false
      error = ''
      p.files = [file, ...p.files!.filter((f) => f !== file)]
      remember()
      status = 'Created'
    }
    modal = ''
  } catch (e) {
    modalError = message(e)
  } finally {
    saving = false
    draw()
    if (modalError) {
      const input = main.querySelector<HTMLInputElement>('dialog input')
      if (input) input.focus()
      else main.querySelector<HTMLButtonElement>('dialog button:not(:disabled)')?.focus()
    } else
      main
        .querySelector<HTMLElement>(creating ? '#current-board' : '[aria-label="Board options"]')
        ?.focus()
  }
}
function Dialog({ children }: { children: ComponentChildren }) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    ref.current!.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        if (!saving) open('')
      }}
    >
      <fieldset disabled={saving} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
        {children}
      </fieldset>
      {modalError && <p role="alert">{modalError}</p>}
      <footer>
        <button disabled={saving} onClick={() => open('')}>
          {modal === 'access' ? 'Close' : 'Cancel'}
        </button>
        {modal !== 'access' && (
          <Button
            disabled={saving || (modal === 'create' && !destination)}
            label={modal === 'create' ? 'Create board' : 'Save defaults'}
            onClick={submit}
          />
        )}
      </footer>
    </dialog>
  )
}
function moveDefault(i: number, j: number) {
  newColumns.splice(j, 0, ...newColumns.splice(i, 1))
  draw()
}
function modalView() {
  if (modal === 'access')
    return (
      <Dialog>
        <h2>Project access</h2>
        <p>On the connected host, save only reviewed primary projects in:</p>
        <code>{configPath || 'Service unavailable. Check extension approvals.'}</code>
        <p>Remove unwanted entries before saving. Use canonical paths. Then choose Refresh.</p>
        <p>
          For read-only previews, save just the destination projects you approve in{' '}
          <code>linked-documents.json</code> beside roots.json, in the same format. Only documents linked
          from saved cards can be previewed.
        </p>
        <textarea
          aria-label="Example roots.json"
          readOnly
          rows={8}
          value={JSON.stringify({ projects: entries.map(pair) }, null, 2)}
          onFocus={(e) => e.currentTarget.select()}
        />
        {entries.map((p) => (
          <p>
            <strong>{p.label}</strong> · {p.error || `${p.files?.length} boards`}
            {p.warnings?.map((w) => (
              <small>{w}</small>
            ))}
          </p>
        ))}
      </Dialog>
    )
  if (modal === 'create')
    return (
      <Dialog>
        <h2>Create board</h2>
        {destination ? (
          <>
            <label>
              Project
              <select
                aria-label="Project"
                value={destination.id}
                onChange={(e) => {
                  destination = available().find((p) => p.id === e.currentTarget.value)!
                  newName = suggested(destination)
                  draw()
                }}
              >
                {available().map((p) => (
                  <option value={p.id}>{p.label}</option>
                ))}
              </select>
            </label>
            <label>
              Filename
              <input
                value={newName}
                onInput={(e) => {
                  newName = e.currentTarget.value
                  draw()
                }}
              />
            </label>
            <code>
              {destination.directory}/{newName}
            </code>
            <p>{names.join(' → ')}</p>
          </>
        ) : (
          <p>
            No accessible projects. <button onClick={() => open('access')}>Project access</button>
          </p>
        )}
      </Dialog>
    )
  if (modal === 'defaults')
    return (
      <Dialog>
        <h2>Default columns</h2>
        <p>For new boards only</p>
        {newColumns.map((n, i) => (
          <div class="row">
            <input
              aria-label={`Column ${i + 1}`}
              value={n}
              onInput={(e) => {
                newColumns[i] = e.currentTarget.value
              }}
            />
            <button aria-label="Move up" disabled={!i} onClick={() => moveDefault(i, i - 1)}>
              ↑
            </button>
            <button
              aria-label="Move down"
              disabled={i === newColumns.length - 1}
              onClick={() => moveDefault(i, i + 1)}
            >
              ↓
            </button>
            <button
              aria-label="Remove"
              onClick={() => {
                newColumns.splice(i, 1)
                draw()
              }}
            >
              ×
            </button>
          </div>
        ))}
        <button
          onClick={() => {
            newColumns.push('')
            draw()
          }}
        >
          + Add column
        </button>
        <button
          onClick={() => {
            newColumns = [...defaults]
            draw()
          }}
        >
          Reset
        </button>
      </Dialog>
    )
}
function draw() {
  const unavailable = entries.filter((p) => p.error).length
  const warnings = entries.reduce((n, p) => n + (p.warnings?.length || 0), 0)
  host.reportPageDirty({
    dirty: !!draft || saving || modal === 'create' || modal === 'defaults',
    reason: 'Kanban has an unsaved edit.',
  })
  render(
    <>
      <header>
        <ProjectTabs
          tabs={tabs()}
          current={project}
          disabled={locked() || scanning}
          select={select}
          reorder={(order) => {
            tabOrder = order
            remember()
            draw()
          }}
        />
        <Menu
          label="Board options"
          items={[
            {
              label: 'Create board…',
              icon: '＋',
              disabled: locked() || scanning,
              run: () => open('create'),
            },
            { label: 'Refresh', icon: '↻', disabled: saving || scanning, run: refresh },
            {
              label: 'Default columns…',
              icon: '▥',
              divider: true,
              disabled: locked(),
              run: () => open('defaults'),
            },
            { label: 'Project access…', icon: '⚿', run: () => open('access') },
          ]}
        />
      </header>
      <div class="toolbar">
        {project &&
          (project.files!.length === 1 ? (
            <strong
              id="current-board"
              role="heading"
              aria-level={2}
              tabIndex={-1}
              aria-label={`Board: ${name}${archive(name) ? ' · Archive' : ''}`}
              title={name}
            >
              {name}
              {archive(name) ? ' · Archive' : ''}
            </strong>
          ) : (
            <select
              id="current-board"
              aria-label="Board"
              disabled={locked()}
              value={name}
              onChange={(e) => select(project!, e.currentTarget.value)}
            >
              {project.files!.map((f) => (
                <option value={f}>
                  {f}
                  {archive(f) ? ' · Archive' : ''}
                </option>
              ))}
            </select>
          ))}
        {board && (!archive(name) || board.archived > 0) && (
          <div class="view-switch" role="group" aria-label="Board view">
            {[false, true].map((archived) => (
              <button
                aria-pressed={showArchive === archived}
                disabled={locked() || scanning || loading}
                onClick={() => {
                  showArchive = archived
                  jump = undefined
                  draw()
                }}
              >
                {archived ? `Archive (${board!.archived})` : 'Active'}
              </button>
            ))}
          </div>
        )}
        <span role="status">{scanning ? 'Refreshing…' : status}</span>
        {!!(warnings || unavailable) && (
          <button class="warn" onClick={() => open('access')}>
            {unavailable} inaccessible · {warnings} skipped
          </button>
        )}
      </div>
      {hint && <small>{hint}</small>}
      {error && (
        <div role="alert">
          {error}{' '}
          <button disabled={saving} onClick={refresh}>
            Refresh
          </button>
        </div>
      )}
      {board && project ? (
        <Viewer
          key={key(project) + name}
          board={board}
          showArchive={showArchive}
          readonly={archive(name)}
          busy={loading || scanning || saving || conflict}
          draft={draft}
          setDraft={setDraft}
          save={save}
          conflict={conflict}
          follow={follow}
          jump={jump}
        />
      ) : !scanning && !loading && !project ? (
        <section class="empty">
          <h2>{unavailable ? 'No accessible boards' : 'No boards yet'}</h2>
          <p>Start with a Markdown file in a project root.</p>
          <Button label="Create board…" onClick={() => open('create')} />{' '}
          <button onClick={() => open('access')}>Project access</button>
        </section>
      ) : null}
      {modalView()}
      {preview && (
        <PreviewDialog
          doc={preview}
          copy={(path) => host.writeClipboard(path)}
          close={() => {
            preview = undefined
            draw()
          }}
        />
      )}
    </>,
    main,
  )
}
host.onReady(async (ctx) => {
  applyHostReady(ctx, document.documentElement)
  active = ctx.directory
  if (started) return
  started = true
  try {
    const saved = (await host.storage.get('selection')) as
      { last: string; choices: Record<string, string>; tabOrder?: string[] } | undefined
    last = saved?.last || ''
    choices = saved?.choices || {}
    if (Array.isArray(saved?.tabOrder)) tabOrder = saved.tabOrder.filter((k) => typeof k === 'string')
    const cols = await host.storage.get('columns')
    if (cols) names = columns(cols as string[])
  } catch (e) {
    hint = `Could not load preferences: ${message(e)}`
  }
  await refresh()
  window.addEventListener('focus', check)
  document.addEventListener('visibilitychange', check)
  setInterval(check, 5000)
})
host.onDirectory((dir) => {
  active = dir
})
