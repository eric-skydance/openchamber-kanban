import type { Card } from './shared.ts'

export type CardLink = { href: string; wiki: boolean }
export type Part = { text: string; link?: CardLink; code?: boolean }

// Share tokenization between display and the service's saved-card check.
// Skip code, images and embeds; a label alone never determines the destination.
const token =
  /`+[^`\n]*`+|!?\[\[[^\[\]\n]+\]\]|!?\[[^\[\]\n]*\]\((?:<[^>\n]+>|(?:[^()\n]|\([^()\n]*\))+)\)|<https?:\/\/[^\s<>]+>|\bhttps?:\/\/[^\s<>`]+/gi

export function parts(s: string) {
  const result: Part[] = []
  let at = 0
  for (const match of s.matchAll(token)) {
    const raw = match[0]
    if (match.index > at) result.push({ text: s.slice(at, match.index) })
    at = match.index + raw.length
    if (raw.startsWith('`')) {
      result.push({ text: raw.replace(/^`+|`+$/g, ''), code: true })
      continue
    }
    if (raw.startsWith('!')) {
      result.push({ text: raw })
      continue
    }
    const wiki = raw.startsWith('[[')
    let href: string,
      label = ''
    if (wiki) {
      ;[href, label] = raw.slice(2, -2).split('|')
    } else if (raw.startsWith('[')) {
      const end = raw.indexOf(']')
      label = raw.slice(1, end)
      href = raw
        .slice(end + 2, -1)
        .trim()
        .replace(/\s+"[^"]*"$/, '')
        .replace(/^<(.+)>$/, '$1')
    } else if (raw.startsWith('<')) href = raw.slice(1, -1)
    else {
      href = raw.replace(/[.,;:!?\]}"']+$/, '')
      if (href.endsWith(')') && !href.includes('(')) href = href.slice(0, -1)
      at -= raw.length - href.length
    }
    href = href.trim()
    const scheme = /^[a-z][\w+.-]*:/i.test(href)
    if (!href || /[\x00-\x1f\\]/.test(href) || (scheme && !/^file:\/\/\//i.test(href) && !webUrl(href)))
      result.push({ text: raw })
    else result.push({ text: label || href, link: { href, wiki } })
  }
  if (at < s.length) result.push({ text: s.slice(at) })
  return result
}

export function cardLines(card: Card) {
  let at = 0,
    fence = ''
  const tasks = new Map(card.tasks.map((t) => [t.at, t]))
  return card.body.split('\n').map((line) => {
    const task = tasks.get(at + line.indexOf('[') + 1)
    at += line.length + 1
    const indent = line.search(/\S/)
    const text = (task ? line.slice(line.indexOf(']') + 1) : line).trim()
    const marker = /^(`{3,}|~{3,})/.exec(text)?.[0]
    if (fence || marker) {
      if (!fence) fence = marker!
      else if (marker?.startsWith(fence) && marker === text) fence = ''
      const tokens: Part[] = [{ text, code: true }]
      return { task, indent, text, tokens }
    }
    const content = text.replace(/(?:^|\s)\^[\w-]+$/, '')
    return { task, indent, text: content, tokens: parts(content) }
  })
}

export function webUrl(href: string) {
  if (!/^https?:\/\//i.test(href) || /[\s\\]/.test(href)) return
  try {
    const url = new URL(href)
    if (!url.username && !url.password) return url.href
  } catch {
    return
  }
}

type Root = { directory: string; files?: string[] }
const dir = (p: Root) => p.directory.replaceAll('\\', '/')
const leaf = (p: Root) => dir(p).split('/').at(-1)

// Resolve by registered directory, never by searching the disk or by tab order.
export function destination<T extends Root>(link: CardLink, source: Root, board: string, roots: T[]) {
  const { href, wiki } = link
  const hash = href.indexOf('#')
  let path: string, fragment: string
  try {
    const raw = hash < 0 ? href : href.slice(0, hash)
    if (/%(?:2f|5c|2e)/i.test(raw)) return
    path = decodeURIComponent(raw)
    fragment = hash < 0 ? '' : decodeURIComponent(href.slice(hash + 1))
  } catch {
    return
  }
  path = path.replace(/^file:\/\/\//i, '/').replace(/^\.\//, '')
  if (/[\x00-\x1f\\?:]/.test(path) || path.startsWith('//')) return
  if (!path) path = board
  const extensionless = !/\.[^/]+$/.test(path)
  if (wiki && extensionless) path += '.md'
  if (wiki && /^kanban\/[^/]+$/i.test(path)) {
    let name = path.slice(7)
    let matches = roots.filter((p) => p.files?.includes(name))
    if (!matches.length && /_done\.md$/i.test(name)) {
      name = name.replace(/_done\.md$/i, '.md')
      matches = roots.filter((p) => p.files?.includes(name))
      fragment ||= 'archive'
    }
    const project = matches.find((p) => dir(p) === dir(source)) ?? (matches.length === 1 && matches[0])
    return project ? { project, path: name, fragment } : undefined
  }
  let base = dir(source)
  if (wiki && /^[^/]+\//.test(path)) {
    const [prefix, ...rest] = path.split('/')
    const exact = roots.filter((p) => leaf(p) === prefix)
    const matches = exact.length ? exact : roots.filter((p) => `${leaf(p)}-docs` === prefix)
    if (matches.length > 1) return
    if (matches.length) {
      base = dir(matches[0])
      path = rest.join('/')
      if (extensionless && !path.startsWith('docs/')) path = 'docs/' + path
    }
  }
  while (path.startsWith('../')) {
    if (!base.includes('/')) return
    base = base.slice(0, base.lastIndexOf('/'))
    path = path.slice(3)
  }
  const segments = path.replace(/^\//, '').split('/')
  if (segments.some((s) => !s || s.startsWith('.'))) return
  const full = path.startsWith('/') ? path : `${base}/${path}`
  const project = roots
    .filter((p) => full.startsWith(dir(p) + '/'))
    .sort((a, b) => dir(b).length - dir(a).length)[0]
  if (!project) return
  path = full.slice(dir(project).length + 1)
  const active = path.replace(/_done\.md$/i, '.md')
  if (active !== path && !project.files?.includes(path) && project.files?.includes(active))
    return { project, path: active, fragment: fragment || 'archive' }
  return { project, path, fragment }
}

export function slug(s: string) {
  return s
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-')
}

export function anchorLine(text: string, fragment: string) {
  if (!fragment) return 0
  const target = slug(fragment)
  return text.split(/\r?\n/).findIndex((line) => {
    if (fragment.startsWith('^')) return line.trimEnd().split(/\s+/).at(-1) === fragment
    const heading = /^ {0,3}#{1,6}\s+(.+)$/.exec(line)
    return heading && slug(heading[1].replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')) === target
  })
}
