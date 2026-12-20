import type { GuestProject, GuestWorktree } from '@openchamber/sdk'

export const defaults = ['Inbox', 'Ready', 'Working', 'Verification', 'Done']
export const archive = (name: string) => /_done\.md$/i.test(name)
export const key = (p: GuestProject) => JSON.stringify([p.id, p.directory])
export function filename(name: string) {
  if (
    !/^[^/\\:*?"<>|\x00-\x1f\x7f]+\.md$/i.test(name) ||
    name.includes('..') ||
    !name.slice(0, -3).trim() ||
    name.trim() !== name ||
    /^(con|prn|aux|nul|com\d|lpt\d)\./i.test(name) ||
    new TextEncoder().encode(name).length > 255
  )
    throw Error('Choose one .md filename without separators, traversal or reserved characters.')
  return name
}
export function suggested(p: GuestProject) {
  const clean = (s: string) =>
    s
      .replace(/[^\p{L}\p{N}_ -]/gu, '')
      .trim()
      .replace(/\s+/g, '_')
  return (
    Array.from(clean(p.name) || clean(p.directory.split(/[\\/]/).pop()!) || 'Project')
      .slice(0, 55)
      .join('') + '_kanban.md'
  )
}
export function columns(values: string[]) {
  const names = values.map((s) => s.trim())
  if (names.some((name) => /(?:^|\s)\^[\w-]+(?=\s|$)/.test(name)))
    throw Error('Remove ^ref tokens from column names. They are reserved for Markdown block IDs.')
  if (
    !names.length ||
    values.some(
      (s, i) =>
        !names[i] || /[\r\n\x00]/.test(s) || /(?:^|\s)\| >$|%%|<!--|^archive$|\s#+$/i.test(s.trim()),
    )
  )
    throw Error('Use at least one nonblank, single-line column without comment or collapse markers.')
  if (new Set(names.map((n) => n.toLowerCase())).size !== names.length)
    throw Error('Use distinct column names.')
  return names
}
export type Project = GuestProject & { label: string }
export function primaries(projects: GuestProject[], trees: GuestWorktree[][], active: string | null) {
  const path = (s: string) => s.replace(/\\/g, '/').replace(/\/+$/, '')
  const copies = new Set<string>()
  const seen = new Set<string>()
  let preferred = ''
  projects.forEach((p, i) => {
    for (const t of trees[i])
      if (path(t.directory) !== path(p.directory)) {
        copies.add(path(t.directory))
        if (active && (path(active) + '/').startsWith(path(t.directory) + '/')) preferred = p.id
      }
  })
  const roots = projects.filter((p) => {
    const dir = path(p.directory)
    if (
      !dir ||
      seen.has(dir) ||
      copies.has(dir) ||
      /^(openchamber:)?chats$/i.test(p.id) ||
      p.name === 'Chats'
    )
      return false
    seen.add(dir)
    return true
  })
  const selected =
    roots.find((p) => p.id === preferred) ??
    roots
      .filter((p) => active && (path(active) + '/').startsWith(path(p.directory) + '/'))
      .sort((a, b) => b.directory.length - a.directory.length)[0]
  return {
    preferred: selected?.directory,
    projects: roots.map((p) => ({
      ...p,
      label: roots.filter((q) => q.name === p.name).length > 1 ? `${p.name} · ${p.directory}` : p.name,
    })),
  }
}
export type Scan = { binding: string; files: string[]; warnings: string[] }
export type Entry = Project & Partial<Scan> & { error?: string }
export type Board = {
  revision: string
  lanes: Lane[]
  standard: boolean
  notice: string
  archived: number
  archiveCards: (Card & { origin?: string })[]
}
export type Lane = { id: string; name: string; collapsed: boolean; cards: Card[]; issue: string }
export type Card = {
  id: string
  body: string
  checked: boolean | null
  ref: string
  tasks: { at: number; checked: boolean }[]
  issue: string
}
