import type { Card } from './shared.ts'

const refPattern = /(?:^|\s)(\^[\w-]+)(?=[ \t]*(?:\r?$))/gm
export const refs = (s: string) => Array.from(s.matchAll(refPattern), (m) => m[1])

// A draft is relative to the list item. The first-line block ID belongs to
// the parent even when a checklist follows it. Never expose it as user text.
export function cardText(card: Card) {
  const [first, ...lines] = card.body.split(/\r?\n/)
  const title = card.ref ? first.replace(/[ \t]*\^[\w-]+[ \t]*$/, '') : first
  const suffix = !title && card.ref ? ' ' + first : first.slice(title.length)
  const titleOnly = refs(lines.join('\n')).length > 0
  const rest = titleOnly ? [] : lines.map((s) => s.replace(/^  /, ''))
  return { text: [title, ...rest].join('\n'), titleOnly, suffix, lines, rest }
}

export function draftBody(text: string, nl: string, card?: Card) {
  const [title, ...lines] = text.split(nl)
  if (!title.trim()) throw Error('Start with a card title.')
  if (refs(text).length) throw Error('Block IDs are managed automatically. Remove the ^ref.')
  const original = card && cardText(card)
  if (original?.titleOnly && lines.length)
    throw Error('Nested ^refs: edit only the title here to preserve block ownership.')
  const rest = original?.titleOnly
    ? original.lines
    : lines.map((s, i) => (original?.rest[i] === s ? original.lines[i] : '  ' + s))
  return [title + (original?.suffix ?? ''), ...rest].join(nl)
}
