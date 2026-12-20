import { randomUUID } from 'node:crypto'
import { fromMarkdown } from 'mdast-util-from-markdown'
import type { Nodes, ListItem } from 'mdast'
import { z } from 'zod'
import { marker } from './header.ts'
import { draftBody, refs } from './card-text.ts'
import { columns, defaults, type Board, type Card, type Lane } from './shared.ts'

type Range = { start: number; end: number }
type Item = Card & Range & { prefix: string; raw: string; origin?: string }
type Section = Omit<Lane, 'cards'> &
  Range & { cards: Item[]; headingEnd: number; insert: number; extra: boolean; suffix: string }
const start = (node: Nodes) => node.position!.start.offset!
const end = (node: Nodes) => node.position!.end.offset!
const afterLine = (s: string, n: number) => n + (s.startsWith('\r\n', n) ? 2 : s[n] === '\n' ? 1 : 0)
const beforeLine = (s: string, n: number) =>
  n - (s.slice(n - 2, n) === '\r\n' ? 2 : s[n - 1] === '\n' ? 1 : 0)
const ambiguous = 'Ambiguous Markdown boundary. Edit this section in a text editor.'
const newline = (s: string) => (s.includes('\r\n') ? '\r\n' : '\n')

// Hide delimiters inside literal nodes *before* looking for a pair. This
// includes fenced blocks inside lists/quotes, and fences inside a comment.
function delimiterSource(source: string, tree: Nodes) {
  const pieces: string[] = []
  let cursor = 0
  function visit(node: Nodes) {
    if (node.type === 'code' || node.type === 'inlineCode' || node.type === 'html') {
      pieces.push(
        source.slice(cursor, start(node)),
        source.slice(start(node), end(node)).replace(/%/g, '_'),
      )
      cursor = end(node)
    } else if ('children' in node) node.children.forEach(visit)
  }
  visit(tree)
  return pieces.join('') + source.slice(cursor)
}

// Keep the complete original item together. Custom boards need one additional
// indented line to remember the source list in an otherwise flat archive.
export function archivedItem(raw: string, origin: string | undefined, nl: string) {
  if (!origin) return raw
  const width = /^(?:[-+*]|\d+[.)])[ \t]+/.exec(raw)![0].length
  const encoded = encodeURIComponent(origin).replaceAll('-', '%2D')
  return `${raw}${nl}${' '.repeat(width)}<!-- kanban:from=${encoded} -->`
}

export function parse(text: string) {
  const offset = marker(text) ?? 0
  if (!offset) throw Error('Not a board.')
  const source = text.slice(offset)
  const nl = newline(text)
  // Mask Obsidian comment blocks without shifting UTF-16 offsets. Never treat
  // literal examples inside a Markdown fence as comment or settings markers.
  const initial = fromMarkdown(source)
  const delimiters = delimiterSource(source, initial)
  let tail = source.length,
    unclosed = false
  const comments: Range[] = []
  const parts: string[] = []
  let cursor = 0
  for (const match of delimiters.matchAll(/^ {0,3}%%[\s\S]*?(?:%%|$(?![\s\S]))/gm)) {
    const raw = match[0],
      pos = match.index
    if (!raw.trimStart().slice(2).endsWith('%%')) unclosed = true
    if (/^ *%%\s*kanban:settings/i.test(raw)) tail = Math.min(tail, pos)
    comments.push({ start: pos + offset, end: pos + offset + raw.length })
    parts.push(source.slice(cursor, pos), raw.replace(/[^\r\n]/g, ' '))
    cursor = pos + raw.length
  }
  const tree = comments.length ? fromMarkdown(parts.join('') + source.slice(cursor)) : initial
  const lanes: Section[] = []
  const archiveCards: Item[] = []
  let current: Section | undefined,
    archiveStart = -1,
    archiveHeading = -1,
    archiveUnsafe = false
  let lastBreak = -1,
    boundary = tail + offset,
    notice = unclosed ? 'Unclosed comment. Read-only until repaired.' : ''
  const occupied = new Set<string>()
  function item(node: ListItem): Item {
    const a = start(node) + offset,
      b = end(node) + offset
    let raw = text.slice(a, b)
    let origin: string | undefined
    if (archiveStart >= 0 && node.children.at(-1)?.type === 'html') {
      const metadata = /\r?\n +<!-- kanban:from=([^\s<>]+) -->$/.exec(raw)
      if (metadata) {
        try {
          const label = decodeURIComponent(metadata[1])
          const original = raw.slice(0, metadata.index)
          if (archivedItem(original, label, nl) === raw) {
            origin = label
            raw = original
          }
        } catch {
          // Unrecognized comments remain in the raw item and block restoration.
        }
      }
    }
    const match = /^((?:[-+*]|\d+[.)])[ \t]+)(?:\[([ xX])\]([ \t]+|(?=\r?\n|$)))?/.exec(raw)
    const prefix = match?.[0] ?? '',
      body = raw.slice(prefix.length)
    const tasks: Card['tasks'] = []
    function visit(child: Nodes) {
      if (child.type === 'listItem') {
        const m = /^(?:[-+*]|\d+[.)])[ \t]+\[([ xX])\](?=\s|$)/.exec(
          source.slice(start(child), end(child)),
        )
        if (m)
          tasks.push({
            at: start(child) + offset - a - prefix.length + m[0].length - 2,
            checked: m[1] !== ' ',
          })
      }
      if ('children' in child) child.children.forEach(visit)
    }
    node.children.forEach(visit)
    const ref = refs(body.split('\n')[0])[0] || ''
    const id = ref && !occupied.has(ref) ? ref : `card-${a}`
    occupied.add(id)
    const issue =
      !match ||
      node.children[0]?.type === 'list' ||
      node.position!.start.column !== 1 ||
      /<!--|%%|\n\S/.test(delimiters.slice(start(node), start(node) + raw.length)) ||
      comments.some((c) => c.start >= a && c.start < b)
        ? ambiguous
        : ''
    return {
      start: a,
      end: b,
      prefix,
      raw,
      origin,
      id,
      ref,
      body,
      checked: match?.[2] ? match[2] !== ' ' : null,
      tasks,
      issue,
    }
  }
  for (const node of tree.children) {
    if (start(node) >= tail) break
    const a = offset + start(node),
      b = offset + end(node),
      raw = text.slice(a, b)
    if (node.type === 'thematicBreak') {
      if (lastBreak >= 0 && current) current.extra = true
      lastBreak = a
      continue
    }
    if (node.type === 'heading' && node.depth === 2) {
      const metadata = raw.search(/[ \t]+(?=<!--|%%|\^[\w-]+(?:[ \t]|$))/)
      const rest = metadata < 0 ? '' : raw.slice(metadata)
      const suffix = /^(?:[ \t]+(?:<!--(?:(?!-->).)*-->|%%(?:(?!%%).)*%%|\^[\w-]+))+[ \t]*$/.test(rest)
        ? rest
        : ''
      const title = raw.slice(0, raw.length - suffix.length)
      const label = title
        .replace(/^ {0,3}##[ \t]*/, '')
        .replace(/\r?\n-+[ \t]*$/, '')
        .replace(/[ \t]+#+[ \t]*$/, '')
        .trim()
      const collapsed = / \| >$/.test(label)
      const name = label.replace(/ \| >$/, '')
      if (/^archive$/i.test(name)) {
        if (archiveStart !== -1) archiveUnsafe = true
        archiveStart = lastBreak >= 0 ? lastBreak : a
        archiveHeading = b
        boundary = Math.min(boundary, archiveStart)
        current = undefined
      } else if (archiveStart !== -1) {
        archiveUnsafe = true
      } else {
        if (lastBreak >= 0 && current) current.extra = true
        current = {
          start: a,
          end: 0,
          id: `lane-${a}`,
          name,
          collapsed,
          cards: [],
          suffix,
          headingEnd: b,
          insert: b,
          issue: /<!--|%%|(?:^|\s)\^[\w-]+(?:\s|$)/.test(title)
            ? 'Ambiguous heading metadata. Edit this section in a text editor.'
            : !/^##[ \t]+\S/.test(raw) || raw.includes('\n') || !name
              ? ambiguous
              : '',
          extra: false,
        }
        lanes.push(current)
      }
    } else if (node.type === 'list') {
      if (archiveStart >= 0) archiveCards.push(...node.children.map(item))
      else if (current) {
        if (lastBreak >= 0) current.extra = true
        current.cards.push(...node.children.map(item))
        current.insert = b
      }
    } else if (archiveStart >= 0) archiveUnsafe = true
    else if (current) {
      current.extra = true
      if (node.type === 'paragraph' && /^[ \t]*\^[\w-]+[ \t]*\r?$/m.test(raw))
        current.issue =
          'Standalone block ID: ownership is ambiguous. Edit this section in a text editor.'
      if (node.type === 'heading') current = undefined
    }
    lastBreak = -1
  }
  if (lastBreak >= 0 && current) current.extra = true
  for (const [i, l] of lanes.entries()) {
    l.end = lanes[i + 1]?.start ?? boundary
    if (comments.some((c) => c.start >= l.start && c.start < l.end)) l.extra = true
    if (l.cards.some((c) => c.issue)) l.issue ||= ambiguous
  }
  if (archiveUnsafe) notice = 'Ambiguous archive boundary. Read-only until repaired.'
  const standard = lanes.length === defaults.length && lanes.every((l, i) => l.name === defaults[i])
  return { lanes, standard, notice, archiveCards, boundary, archiveHeading, tail: tail + offset }
}
function publicCard({ id, body, checked, ref, tasks, issue }: Item): Card {
  return { id, body, checked, ref, tasks, issue }
}
export function view({ text, revision }: { text: string; revision: string }): Board {
  const { lanes, standard, notice, archiveCards } = parse(text)
  return {
    revision,
    standard,
    notice,
    archived: archiveCards.length,
    archiveCards: archiveCards.map((c) => ({ ...publicCard(c), origin: c.origin })),
    lanes: lanes.map(({ id, name, collapsed, cards, issue }) => ({
      id,
      name,
      collapsed,
      issue,
      cards: cards.map(publicCard),
    })),
  }
}

const id = z.string().min(1),
  str = z.string()
export const command = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('add'), lane: id, body: str }),
  z.strictObject({ op: z.literal('edit'), card: id, body: str, draft: z.literal(true).optional() }),
  z.strictObject({ op: z.literal('move'), card: id, lane: id, before: id.optional() }),
  z.strictObject({ op: z.literal('toggle'), card: id, at: z.number().int().optional() }),
  z.strictObject({ op: z.literal('delete'), card: id }),
  z.strictObject({ op: z.literal('archive'), card: id }),
  z.strictObject({ op: z.literal('restore'), card: id, lane: id }),
  z.strictObject({ op: z.literal('column'), name: str }),
  z.strictObject({ op: z.literal('rename'), lane: id, name: str }),
  z.strictObject({ op: z.literal('shift'), lane: id, by: z.union([z.literal(-1), z.literal(1)]) }),
  z.strictObject({ op: z.literal('collapse'), lane: id }),
  z.strictObject({ op: z.literal('remove'), lane: id }),
])
export type Command = z.infer<typeof command>

function replace(text: string, a: number, b: number, value: string) {
  return text.slice(0, a) + value + text.slice(b)
}
function insert(text: string, at: number, value: string, gap = 1) {
  const nl = newline(text)
  const before = text.slice(0, at),
    after = text.slice(at)
  const left =
    before.endsWith('\n\n') || before.endsWith('\r\n\r\n') ? 0 : before.endsWith('\n') ? gap - 1 : gap
  const right = !after ? Number(text.endsWith('\n')) : after.startsWith(nl) ? 0 : gap
  return before + nl.repeat(left) + value + nl.repeat(right) + after
}
function excise(text: string, a: number, b: number) {
  if (b === text.length && !text.endsWith('\n')) return { a: beforeLine(text, a), b }
  return { a, b: afterLine(text, b) }
}
function must<T>(v: T | undefined): T {
  if (v === undefined) throw Error('Target not found. Refresh.')
  return v
}
function safe(section: Section) {
  if (section.issue) throw Error(section.issue)
}
function structure(lanes: Section[]) {
  return lanes.map((l) => [l.name, l.collapsed, l.suffix, l.cards.map((c) => c.raw)])
}
function setCheck(c: Item, on: boolean) {
  const box = on ? '[x]' : '[ ]'
  return (c.checked === null ? c.prefix + box + ' ' : c.prefix.replace(/\[[ xX]\]/, box)) + c.body
}
export function edit(text: string, cmd: Command) {
  return applyEdit(text, cmd).text
}
export function applyEdit(text: string, request: Command) {
  const doc = parse(text)
  if (doc.notice) throw Error(doc.notice)
  const { lanes, standard } = doc,
    nl = newline(text)
  // A parent checkbox is an explicit workflow action. Route it through the
  // ordinary move path, except when a pre-existing mismatch only needs a tick
  // corrected in its current lane.
  function resolveToggle(): Command {
    if (!standard || request.op !== 'toggle' || request.at !== undefined) return request
    const source = must(lanes.find((l) => l.cards.some((c) => c.id === request.card)))
    const card = must(source.cards.find((c) => c.id === request.card))
    if (card.checked === null) throw Error('This item has no checkbox. Move it between columns instead.')
    if (card.checked !== (source.name === 'Done')) return request
    return { op: 'move', card: card.id, lane: lanes[card.checked ? 3 : 4].id }
  }
  const cmd = resolveToggle()
  let out = text
  let subject: Item | undefined
  let focusLane: Section | undefined
  const lane = (id: string) => must(lanes.find((l) => l.id === id))
  const body = (s: string) => {
    if (!s.trim() || /\0|\r(?!\n)|<!--|%%/.test(s))
      throw Error('Enter card text without embedded comments or control characters.')
    // Trailing blank lines are list separators, not part of a Markdown item.
    const lines = s.split(/\r?\n/)
    while (lines.length > 1 && !lines.at(-1)!.trim()) lines.pop()
    return lines.join(nl)
  }
  if ('name' in cmd) {
    const name = columns([cmd.name])[0]
    if (
      /^archive$/i.test(name) ||
      lanes.some(
        (l) => l.name.toLowerCase() === name.toLowerCase() && (cmd.op === 'column' || l.id !== cmd.lane),
      )
    )
      throw Error('Use a unique column name. Archive is reserved.')
    if (cmd.op === 'column') {
      out = insert(text, doc.boundary, '## ' + name, 2)
      lanes.push({
        name,
        cards: [],
        collapsed: false,
        id: '',
        issue: '',
        start: 0,
        end: 0,
        insert: 0,
        headingEnd: 0,
        extra: false,
        suffix: '',
      })
    } else {
      const l = lane(cmd.lane)
      safe(l)
      out = replace(text, l.start, l.headingEnd, `## ${name}${l.collapsed ? ' | >' : ''}${l.suffix}`)
      l.name = name
    }
  } else if (cmd.op === 'collapse' || cmd.op === 'remove' || cmd.op === 'shift') {
    const l = lane(cmd.lane),
      i = lanes.indexOf(l)
    safe(l)
    if (cmd.op === 'collapse') {
      l.collapsed = !l.collapsed
      out = replace(text, l.start, l.headingEnd, `## ${l.name}${l.collapsed ? ' | >' : ''}${l.suffix}`)
    } else {
      if (l.extra)
        throw Error('This column contains additional Markdown. Move or remove it in a text editor.')
      if (cmd.op === 'remove') {
        if (l.suffix)
          throw Error('Removing this column would discard heading metadata. Use a text editor.')
        if (l.cards.length) throw Error('Remove only empty columns.')
        const cut = excise(text, l.start, l.headingEnd)
        out = replace(text, cut.a, cut.b, '')
        lanes.splice(i, 1)
      } else {
        const j = i + cmd.by,
          other = must(lanes[j])
        safe(other)
        if (other.extra) throw Error(ambiguous)
        const [left, right] = i < j ? [l, other] : [other, l]
        const content = (s: Section) => text.slice(s.start, s.insert)
        out = replace(
          text,
          left.start,
          right.insert,
          content(right) + text.slice(left.insert, right.start) + content(left),
        )
        ;[lanes[i], lanes[j]] = [lanes[j], lanes[i]]
      }
    }
  } else if (cmd.op === 'restore') {
    const dest = lane(cmd.lane)
    safe(dest)
    const c = must(doc.archiveCards.find((c) => c.id === cmd.card))
    if (c.issue) throw Error(c.issue)
    if (standard && (dest.name !== 'Done' || !c.checked || c.tasks.some((t) => !t.checked)))
      throw Error('Restore only completed cards to Done.')
    const cut = excise(text, c.start, c.end)
    if (c.end === text.length && !text.endsWith('\n')) {
      while (cut.a > doc.archiveHeading && text[cut.a - 1] === '\n') cut.a = beforeLine(text, cut.a)
    } else if (doc.archiveCards.length === 1 && text.slice(doc.archiveHeading, c.start) === nl + nl) {
      cut.a -= nl.length
    }
    out = replace(text, cut.a, cut.b, '')
    out = insert(out, dest.insert, c.raw, dest.cards.length ? 1 : 2)
    doc.archiveCards.splice(doc.archiveCards.indexOf(c), 1)
    dest.cards.push(c)
    subject = c
    focusLane = dest
  } else if (cmd.op === 'add') {
    const l = lane(cmd.lane)
    safe(l)
    let ref = ''
    do {
      ref = '^k-' + randomUUID().slice(0, 12)
    } while (text.includes(ref))
    const draft = draftBody(body(cmd.body), nl)
    const raw = '- [ ] ' + draft.replace(/^[^\r\n]*/, (title) => `${title} ${ref}`)
    if (standard && l.name === 'Done') throw Error('Move a reviewed card to Done to complete it.')
    out = insert(text, l.insert, raw, l.cards.length ? 1 : 2)
    l.cards.push({ raw } as Item)
  } else {
    const from = must(lanes.find((l) => l.cards.some((c) => c.id === cmd.card)))
    safe(from)
    const c = must(from.cards.find((c) => c.id === cmd.card))
    subject = c
    focusLane = from
    const update = (raw: string) => {
      out = replace(text, c.start, c.end, raw)
      c.raw = raw
    }
    if (cmd.op === 'edit') {
      const input = body(cmd.body)
      const next = cmd.draft ? draftBody(input, nl, c) : input
      const continuation = (s: string) => s.split(/\r?\n/).slice(1).join('\n')
      if (
        JSON.stringify(refs(next)) !== JSON.stringify(refs(c.body)) ||
        (refs(next.split('\n')[0])[0] ?? '') !== c.ref
      )
        throw Error('Keep existing ^refs on their original owners.')
      if (refs(continuation(c.body)).length && continuation(next) !== continuation(c.body))
        throw Error('Nested ^refs: edit only the title here to preserve block ownership.')
      const separator = c.checked !== null && c.prefix.endsWith(']') && !/^\s/.test(next) ? ' ' : ''
      update(c.prefix + separator + next)
    } else if (cmd.op === 'toggle') {
      if (cmd.at === undefined) {
        if (standard && !c.checked && c.tasks.some((t) => !t.checked))
          throw Error('Finish all subtasks before completing this card in Done.')
        update(setCheck(c, !c.checked))
      } else {
        const task = must(c.tasks.find((t) => t.at === cmd.at))
        update(c.prefix + replace(c.body, task.at, task.at + 1, task.checked ? ' ' : 'x'))
      }
    } else {
      const cut = excise(text, c.start, c.end)
      // Undo the blank separator introduced when placing a lone card after a
      // heading. Repeated check/reopen cycles must not grow empty lanes.
      if (
        (cmd.op === 'move' || cmd.op === 'archive') &&
        from.cards.length === 1 &&
        text.slice(from.headingEnd, c.start) === nl + nl &&
        (cut.b === text.length || text.startsWith(nl, cut.b))
      )
        cut.a -= nl.length
      out = replace(text, cut.a, cut.b, '')
      from.cards.splice(from.cards.indexOf(c), 1)
      const adjust = (at: number) => (at >= cut.b ? at - (cut.b - cut.a) : Math.min(at, cut.a))
      if (cmd.op === 'move') {
        const dest = lane(cmd.lane)
        focusLane = dest
        safe(dest)
        if (standard && dest !== from) {
          const done = dest.name === 'Done'
          if (done && c.tasks.some((t) => !t.checked))
            throw Error('Finish all subtasks before moving to Done.')
          c.raw = setCheck(c, done)
        }
        const before = cmd.before ? must(dest.cards.find((item) => item.id === cmd.before)) : undefined
        const at = before?.start ?? dest.cards.at(-1)?.end ?? dest.headingEnd
        out = insert(out, adjust(at), c.raw, !before && !dest.cards.length ? 2 : 1)
        dest.cards.splice(before ? dest.cards.indexOf(before) : dest.cards.length, 0, c)
      } else if (cmd.op === 'archive') {
        if (standard && from.name !== 'Done') throw Error('Archive only completed Done cards.')
        if (!c.checked || c.tasks.some((t) => !t.checked) || /\n[ \t]+[-+*] \[ \]/.test(c.raw))
          throw Error('Finish the card and all subtasks before archiving.')
        c.origin = standard ? undefined : from.name
        const existing = doc.archiveHeading >= 0
        const first = doc.archiveCards[0]
        out = insert(
          out,
          adjust(first?.start ?? (existing ? doc.archiveHeading : doc.tail)),
          (existing ? '' : `***${nl}${nl}## Archive${nl}${nl}`) + archivedItem(c.raw, c.origin, nl),
          first ? 1 : 2,
        )
        doc.archiveCards.unshift(c)
      }
    }
  }
  // Reparse as a postcondition: no hidden cards, split lists, lost columns,
  // or accidentally active settings/archive content may result from an edit.
  const next = parse(out)
  if (next.lanes.some((l) => l.issue && !lanes.some((old) => old.issue && old.name === l.name)))
    throw Error(ambiguous)
  if (
    next.notice ||
    next.archiveCards.length !== doc.archiveCards.length ||
    next.archiveCards.some(
      (c, i) => c.raw !== doc.archiveCards[i].raw || c.origin !== doc.archiveCards[i].origin,
    ) ||
    JSON.stringify(structure(next.lanes)) !== JSON.stringify(structure(lanes)) ||
    out.endsWith('\n') !== text.endsWith('\n')
  )
    throw Error(ambiguous)
  // The postcondition above proves a one-to-one correspondence for this
  // transformation only. Resolve the original object in the edited layout,
  // then take the *new* revision's ID. Never reuse an old byte offset.
  let focus: string | undefined
  if (!standard && next.standard && next.lanes[4].cards.some((c) => c.tasks.some((t) => !t.checked)))
    throw Error('Resolve unfinished subtasks in Done before switching to the standard workflow.')
  if (subject && focusLane) {
    const resultLane = next.lanes[lanes.indexOf(focusLane)]
    const resultCard = resultLane.cards[focusLane.cards.indexOf(subject)]
    focus = resultCard && !resultLane.collapsed ? resultCard.id : resultLane.id
    if (cmd.op === 'edit' && resultCard.checked !== subject.checked)
      throw Error('Change completion via the board controls.')
    if (next.standard && resultLane.name === 'Done' && resultCard) {
      const unfinished = (item: Item) => item.tasks.filter((t) => !t.checked).length
      if (unfinished(resultCard) > unfinished(subject))
        throw Error('Reopen the card before adding unfinished subtasks in Done.')
    }
  }
  return { text: out, focus }
}
