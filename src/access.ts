import { createHash, randomUUID } from 'node:crypto'
import { constants as fs } from 'node:fs'
import { open, realpath, lstat, opendir, rename, unlink, link } from 'node:fs/promises'
import { dirname, join, isAbsolute, normalize, parse } from 'node:path'
import { z } from 'zod'
import { archive, filename, type Scan } from './shared.ts'
import { HEADER, MAX, marker, initial } from './header.ts'

const pair = z.strictObject({ id: z.string().min(1), directory: z.string().min(1) })
export const target = pair.extend({ binding: z.string(), name: z.string() })
export type Pair = z.infer<typeof pair>
export type Target = z.infer<typeof target>
const config = z.strictObject({ projects: z.array(pair) })
const digest = (s: string) => createHash('sha256').update(s).digest('hex')
function identity(s: { dev: number; ino: number }) {
  return `${s.dev}:${s.ino}`
}
const noFollow = fs.O_NOFOLLOW || 0
function existing(name: string) {
  if (!/^[^/\\\0]+\.md$/i.test(name) || (process.platform === 'win32' && name.includes(':')))
    throw Error('Expected a direct Markdown file.')
  return name
}
export function explain(e: unknown) {
  const code = (e as NodeJS.ErrnoException)?.code
  if (code)
    return (
      (
        {
          ENOENT: 'Project or board disappeared. Refresh.',
          EEXIST: 'Already exists. Choose another name.',
          EPERM: 'Permission denied.',
          EACCES: 'Permission denied.',
          ELOOP: 'Symlink refused.',
        } as Record<string, string>
      )[code] || `Filesystem error: ${code}`
    )
  return e instanceof Error ? e.message : 'Operation failed'
}

async function regular(path: string, limit: number, prefix = false) {
  const stat = await lstat(path)
  if (!stat.isFile() || stat.nlink !== 1) throw Error('Only regular unlinked files supported.')
  const handle = await open(path, fs.O_RDONLY | noFollow | fs.O_NONBLOCK)
  try {
    const s = await handle.stat()
    if (!s.isFile() || s.nlink !== 1 || identity(s) !== identity(stat))
      throw Error('File changed during open.')
    if (!prefix && s.size > limit) throw Error(`File exceeds ${limit} bytes.`)
    const bytes = Buffer.alloc(Math.min(s.size, limit))
    let pos = 0
    while (pos < bytes.length) {
      const { bytesRead } = await handle.read(bytes, pos, bytes.length - pos, pos)
      if (!bytesRead) throw Error('File changed during read.')
      pos += bytesRead
    }
    const after = await handle.stat()
    if (after.ctimeMs !== s.ctimeMs || after.size !== s.size) throw Error('File changed during read.')
    const text = bytes.toString()
    if (!prefix && (!bytes.equals(Buffer.from(text)) || text.includes('\0')))
      throw Error('Expected UTF-8 text.')
    return { text, mode: s.mode & 0o777, revision: digest(`${identity(s)}:${s.ctimeMs}:${text}`) }
  } finally {
    await handle.close()
  }
}

const queue = new Map<string, Promise<unknown>>()
async function serialized<T>(key: string, fn: () => Promise<T>) {
  const next = (queue.get(key) ?? Promise.resolve()).catch(() => {}).then(fn)
  queue.set(key, next)
  try {
    return await next
  } finally {
    if (queue.get(key) === next) queue.delete(key)
  }
}
export class Store {
  readonly configPath: string
  constructor(dataDir: string) {
    if (!isAbsolute(dataDir)) throw Error('Missing service data directory')
    this.configPath = join(dataDir, 'roots.json')
  }
  async projects() {
    try {
      const roots = config.parse(JSON.parse((await regular(this.configPath, 256 * 1024)).text)).projects
      if (
        new Set(roots.map((r) => r.id)).size !== roots.length ||
        roots.some(
          (r) =>
            !r.id.trim() ||
            r.directory.includes('\0') ||
            !isAbsolute(r.directory) ||
            normalize(r.directory) !== r.directory ||
            parse(r.directory).root === r.directory ||
            /^(openchamber:)?chats$/i.test(r.id),
        )
      )
        throw Error()
      return roots
    } catch {
      throw Error('Missing, invalid or unreadable roots.json. See Project access.')
    }
  }
  async root(p: Pair, binding?: string) {
    const roots = await this.projects()
    const root = roots.find((r) => r.id === p.id)?.directory
    if (!root || root !== p.directory) throw Error('Not authorized in roots.json. See Project access.')
    const s = await lstat(root)
    if (!s.isDirectory() || (await realpath(root)) !== root)
      throw Error('Use a canonical primary directory, not a symlink.')
    // A linked checkout can itself have a registration. Inspect only the
    // standard indirection marker, never follow a path from its contents.
    const git = join(root, '.git')
    try {
      if (
        (await lstat(git)).isFile() &&
        /^gitdir: .*[/\\]worktrees[/\\][^/\\\r\n]+\s*$/i.test((await regular(git, 4096, true)).text)
      )
        throw Error('Linked worktree excluded. Configure the primary directory.')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    }
    const token = digest(JSON.stringify([p.id, root, identity(s)]))
    if (binding !== undefined && token !== binding) throw Error('Project changed. Refresh.')
    return { root, binding: token }
  }
  async scan(p: Pair): Promise<Scan> {
    const { root, binding } = await this.root(p)
    const files: string[] = [],
      warnings: string[] = []
    const pending: Promise<void>[] = []
    for await (const d of await opendir(root)) {
      if (!d.isFile() || !d.name.toLowerCase().endsWith('.md')) continue
      const name = d.name
      pending.push(
        (async () => {
          try {
            existing(name)
            const { text } = await regular(join(root, name), HEADER + 1, true)
            if (marker(text)) files.push(name)
          } catch (e) {
            warnings.push(`${name}: ${explain(e)}`)
          }
        })(),
      )
      if (pending.length === 4) {
        await Promise.all(pending)
        pending.length = 0
      }
    }
    await Promise.all(pending)
    await this.root(p, binding)
    return {
      binding,
      files: files.sort((a, b) => Number(archive(a)) - Number(archive(b)) || a.localeCompare(b)),
      warnings: warnings.sort(),
    }
  }
  async read(t: Target) {
    const { root } = await this.root(t, t.binding)
    const file = await regular(join(root, existing(t.name)), MAX)
    if (!marker(file.text)) throw Error('No longer a recognized board.')
    return file
  }
  // Only called after resolving an actual link from a revision-checked card.
  // A board grant alone does not grant reads of other project files.
  async linkedDocument(p: Pair, binding: string, path: string) {
    const parts = path.split('/')
    const markdown =
      /\.md$/i.test(path) &&
      (parts.length === 1 || /^(docs|fleet|research|provisioning)$/.test(parts[0]))
    const report = parts[0] === 'research' && /\.json$/i.test(path)
    if (
      !(markdown || report) ||
      /[\\:\x00-\x1f]/.test(path) ||
      parts.some((part) => !part || part.startsWith('.'))
    )
      throw Error('Preview supports project Markdown, documentation and research reports only.')
    const file = join(p.directory, path)
    const verify = async () => {
      await this.root(p, binding)
      const grants = join(dirname(this.configPath), 'linked-documents.json')
      try {
        const { projects } = config.parse(JSON.parse((await regular(grants, 256 * 1024)).text))
        if (!projects.some((r) => r.id === p.id && r.directory === p.directory)) throw Error()
      } catch {
        throw Error('Document previews are off for this project. See Project access.')
      }
      if ((await realpath(file)) !== file) throw Error('Linked document must use its canonical path.')
    }
    await verify()
    const doc = await regular(file, MAX)
    await verify()
    return doc.text
  }
  async save(
    t: Target,
    operation:
      { title: string; columns: string[] } | { revision: string; change: (source: string) => string },
  ) {
    const name = 'change' in operation ? existing(t.name) : filename(t.name)
    if (archive(name)) throw Error('Companion archives are read-only.')
    return serialized(t.directory, async () => {
      const { root } = await this.root(t, t.binding)
      const path = join(root, name)
      let mode: number | undefined, text: string
      const check = async (rev: string) => {
        const current = await this.read(t)
        if (rev !== current.revision)
          throw Error('Conflict: board changed on disk. Reload before editing.')
        return current
      }
      if ('change' in operation) {
        const file = await check(operation.revision)
        text = operation.change(file.text)
        mode = file.mode
      } else text = initial(operation.title, operation.columns)
      if (
        Buffer.byteLength(text) > MAX ||
        !marker(text) ||
        text.includes('\0') ||
        Buffer.from(text).toString() !== text
      )
        throw Error('Invalid board or over 512 KiB.')
      const tmp = join(root, `.kanban-${randomUUID()}.tmp`)
      const handle = await open(tmp, 'wx', 0o600)
      const staged = identity(await handle.stat())
      let published = false
      try {
        try {
          await handle.writeFile(text)
          if (mode !== undefined) await handle.chmod(mode)
          await handle.sync()
        } finally {
          await handle.close()
        }
        await this.root(t, t.binding)
        const ready = await lstat(tmp)
        if (!ready.isFile() || ready.nlink !== 1 || identity(ready) !== staged)
          throw Error('Staging file changed. Refresh.')
        if ('change' in operation) {
          await check(operation.revision)
          await rename(tmp, path)
          published = true
        } else await link(tmp, path)
      } finally {
        if (!published && (await realpath(root).catch(() => null)) === root) {
          const remaining = await lstat(tmp).catch(() => null)
          if (remaining && identity(remaining) === staged) await unlink(tmp)
        }
      }
      const result = await this.read(t)
      if (result.text !== text) throw Error('Conflict: file changed immediately after save. Refresh.')
      return result
    })
  }
}
export { pair }
