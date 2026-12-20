import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile, mkdir, symlink, rm, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/access.ts'
import { defaults, primaries, suggested, columns } from '../src/shared.ts'

test('worktree selection keeps registered subprojects, deduplicates primaries, excludes Chats', () => {
  const rows = ['/r', '/r/sub', '/r', '/copy', '/chats'].map((directory, i) => ({
    id: String(i),
    name: i === 4 ? 'Chats' : 'Board',
    directory,
  }))
  const { projects, preferred } = primaries(rows, [[{ directory: '/copy' }], [], [], [], []], '/copy')
  assert.deepEqual(
    projects.map((p) => p.directory),
    ['/r', '/r/sub'],
  )
  assert.notEqual(projects[0].label, projects[1].label)
  assert.equal(preferred, '/r')
  assert.equal(suggested({ ...rows[1], name: '../' }), 'sub_kanban.md')
  for (const bad of [[], [' '], ['One', ' one'], ['Hi\nTwo']]) assert.throws(() => columns(bad))
})
test('allowlist, bounded YAML discovery, direct children only and exclusive creation', async (t) => {
  const base = await mkdtemp(join(await realpath(tmpdir()), 'kanban-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const store = new Store(base)
  const p = { id: 'a', directory: join(base, 'a') },
    q = { id: 'b', directory: join(p.directory, 'b') }
  await mkdir(q.directory, { recursive: true })
  await assert.rejects(store.scan(p), /roots.json/)
  await writeFile(store.configPath, JSON.stringify({ projects: [p, q] }))
  await assert.rejects(store.scan({ ...p, directory: q.directory }), /authorized/)
  const files = {
    'arbitrary.md': '---\nview: "board"\n---\n',
    'old_done.md': '---\nkanban-plugin: basic\n---\n',
    'other.md': '# Intro\n---\nview: board\n---\n',
    'broken.md': '---\nview: [\n---\n',
    'huge.md': '---\n#' + 'x'.repeat(20_000) + '\nview: board\n---\n',
  }
  for (const [name, text] of Object.entries(files)) await writeFile(join(p.directory, name), text)
  await symlink(join(p.directory, 'arbitrary.md'), join(p.directory, 'link.md'))
  const empty = await store.scan(q)
  assert.deepEqual(empty.files, [])
  const target = { ...q, binding: empty.binding, name: 'nested.md' }
  const results = await Promise.allSettled(
    ['A', 'B'].map((title) => store.save(target, { title, columns: defaults })),
  )
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  const contents = await readFile(join(q.directory, 'nested.md'), 'utf8')
  assert.match(
    contents,
    /^---\nview: board\nkanban-plugin: board\n---\n\n# [AB]\n\n## Inbox\n\n## Ready\n\n## Working\n\n## Verification\n\n## Done\n$/,
  )
  const report = await store.scan(p)
  assert.deepEqual(report.files, ['arbitrary.md', 'old_done.md'])
  assert.equal(report.warnings.length, 2)
  for (const [name, text] of Object.entries(files))
    assert.equal(await readFile(join(p.directory, name), 'utf8'), text)
})
