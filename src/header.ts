import { parseDocument } from 'yaml'
import { columns } from './shared.ts'

export const HEADER = 16 * 1024
export const MAX = 512 * 1024
export function marker(text: string) {
  const start = /^\uFEFF?---[ \t]*\r?\n/.exec(text)
  if (!start) return null
  const close = /^---[ \t]*\r?$/m.exec(text.slice(start[0].length))
  if (!close) throw Error('Missing YAML delimiter within 16 KiB')
  const end = start[0].length + close.index + close[0].length
  if (Buffer.byteLength(text.slice(0, end)) > HEADER) throw Error('YAML exceeds 16 KiB')
  const doc = parseDocument(text.slice(start[0].length, start[0].length + close.index), {
    logLevel: 'error',
    prettyErrors: false,
  })
  if (doc.errors.length) throw Error('Invalid YAML')
  const type = doc.get('kanban-plugin')
  if (
    doc.get('view') !== 'board' &&
    !(typeof type === 'string' && ['board', 'basic', 'list', 'table'].includes(type))
  )
    return null
  return end + (text[end] === '\n' ? 1 : 0)
}
export function initial(title: string, names: string[]) {
  if (!title.trim() || /[\r\n\0]|%%|<!--/.test(title)) throw Error('Use a single-line board title.')
  return `---\nview: board\nkanban-plugin: board\n---\n\n# ${title.trim()}\n\n${columns(names)
    .map((n) => '## ' + n)
    .join('\n\n')}\n`
}
