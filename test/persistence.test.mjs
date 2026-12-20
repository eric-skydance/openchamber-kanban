import test from 'node:test'
import assert from 'node:assert/strict'
import {
  chmod,
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/access.ts'
import { edit, view } from '../src/markdown.ts'
import { initial } from '../src/header.ts'
import { defaults } from '../src/shared.ts'

async function setup(t) {
  const base = await mkdtemp(join(await realpath(tmpdir()), 'kanban-'))
  const root = join(base, 'primary'),
    other = join(base, 'other'),
    name = 'Test.md',
    path = join(root, name)
  const p = { id: 'primary', directory: root }
  const config = JSON.stringify({ projects: [p] })
  const source = initial('Review', defaults)
    .replace('## Inbox', '## Inbox\n\n- [ ] A ^a\n  - [ ] Child')
    .replaceAll('\n', '\r\n')
  await mkdir(root)
  await mkdir(other)
  t.after(() => rm(base, { recursive: true, force: true }))
  const store = new Store(base)
  await writeFile(store.configPath, config)
  await writeFile(path, source)
  await chmod(path, 0o640)
  const target = { ...p, name, binding: (await store.scan(p)).binding }
  const { revision } = await store.read(target)
  const change = (text) => edit(text, { op: 'edit', card: '^a', body: 'Changed ^a\n  - [ ] Child' })
  return { other, root, path, source, p, config, store, target, revision, change }
}
test('competing writes serialize; stale revision, mode preservation, external same-size change', async (t) => {
  const { path, source, store, target, revision, change } = await setup(t)
  const saves = await Promise.allSettled([1, 2].map(() => store.save(target, { revision, change })))
  assert.equal(saves.filter((r) => r.status === 'fulfilled').length, 1)
  assert.match(saves.find((r) => r.status === 'rejected').reason.message, /Conflict/)
  assert.equal(await readFile(path, 'utf8'), source.replace('A ^a', 'Changed ^a'))
  assert.equal((await stat(path)).mode & 0o777, 0o640)
  const fresh = await store.read(target)
  const external = fresh.text.replace('Changed', 'Outside')
  await writeFile(path, external)
  await assert.rejects(store.save(target, { revision: fresh.revision, change }), /Conflict/)
  assert.equal(await readFile(path, 'utf8'), external)
})
test('final check handles revocation, interruption and external race after staging', async (t) => {
  const { path, source, root, store, target, config, revision, change } = await setup(t)
  const original = store.root.bind(store)
  for (const kind of ['interrupt', 'revoke', 'race']) {
    store.root = async (...args) => {
      if ((await readdir(root)).some((n) => n.endsWith('.tmp'))) {
        if (kind === 'interrupt') throw Error('Interrupted save')
        if (kind === 'revoke') await writeFile(store.configPath, '{}')
        if (kind === 'race') await writeFile(path, source + 'external\r\n')
      }
      return original(...args)
    }
    await assert.rejects(store.save(target, { revision, change }), /Interrupted|roots.json|Conflict/)
    assert.deepEqual(await readdir(root), ['Test.md'])
    assert.equal(await readFile(path, 'utf8'), source + (kind === 'race' ? 'external\r\n' : ''))
    await writeFile(store.configPath, config)
  }
})
test('reject malicious names, hard links, symlinks, unrelated files and read-only archives', async (t) => {
  const { path, source, root, other, store, target, revision, change } = await setup(t)
  const outside = join(other, 'out.md')
  await writeFile(outside, source)
  await symlink(outside, join(root, 'symlink.md'))
  await link(outside, join(root, 'hard.md'))
  await writeFile(join(root, 'notes.md'), 'unrelated')
  await writeFile(join(root, 'Test_done.md'), source)
  for (const name of [
    '../other/out.md',
    '..\\other\\out.md',
    '/out.md',
    'x/y.md',
    'x\0.md',
    'foo.txt',
    'symlink.md',
    'hard.md',
    'notes.md',
    'Test_done.md',
    'test_DONE.MD',
  ]) {
    const file = { ...target, name }
    await assert.rejects(store.save(file, { title: 'bad', columns: defaults }))
    await assert.rejects(store.save(file, { revision, change }))
  }
  await assert.rejects(store.read({ ...target, name: 'notes.md' }), /recognized/)
  assert.equal(await readFile(outside, 'utf8'), source)
  assert.equal(await readFile(path, 'utf8'), source)
  await unlink(path)
  await symlink(outside, path)
  await assert.rejects(store.save(target, { revision, change }))
})
test('missing, linked, replaced roots and malformed configuration fail closed', async (t) => {
  const { p, store, target, root, other, config } = await setup(t)
  for (const invalid of [
    '{',
    JSON.stringify({ projects: [p, p] }),
    JSON.stringify({ projects: [p, { directory: '../x', id: 'b' }] }),
  ]) {
    await writeFile(store.configPath, invalid)
    await assert.rejects(store.scan(p), /roots.json/)
  }
  await writeFile(store.configPath, config)
  await writeFile(join(root, '.git'), 'gitdir: /synthetic/.git/worktrees/linked\n')
  await assert.rejects(store.scan(p), /worktree/)
  await rename(root, root + '-old')
  await assert.rejects(store.scan(p), { code: 'ENOENT' })
  await symlink(other, root)
  await assert.rejects(store.read(target), /canonical/)
  await unlink(root)
  await mkdir(root)
  await assert.rejects(store.save(target, { title: 'bad', columns: defaults }), /changed/)
  assert.deepEqual(await readdir(root), [])
})
test('unreadable, vanished and oversized files do not prevent other scans', async (t) => {
  const { root, path, p, store, target } = await setup(t)
  const good = join(root, 'Other.md')
  await writeFile(good, initial('Good', defaults))
  await chmod(path, 0)
  try {
    const result = await store.scan(p)
    assert.deepEqual(result.files, ['Other.md'])
    assert.match(result.warnings.join(' '), /Permission denied/)
  } finally {
    await chmod(path, 0o600)
  }
  await writeFile(path, initial('Big', defaults) + 'x'.repeat(524288))
  await assert.rejects(store.read(target), /exceeds/)
  await unlink(path)
  await assert.rejects(store.read(target), { code: 'ENOENT' })
})
test('structured mutations survive disk reload with unchanged YAML and CRLF', async (t) => {
  const { path, store, target } = await setup(t)
  const disk = async () => view(await store.read(target))
  const run = async (command) => {
    const { revision } = await disk()
    await store.save(target, { revision, change: (s) => edit(s, command) })
    const text = await readFile(path, 'utf8')
    assert.ok(text.startsWith('---\r\nview: board\r\nkanban-plugin: board\r\n---\r\n'))
    assert.doesNotMatch(text, /(?<!\r)\n/)
    return disk()
  }
  let b = await disk()
  b = await run({ op: 'toggle', card: '^a', at: b.lanes[0].cards[0].tasks[0].at })
  b = await run({ op: 'move', card: '^a', lane: b.lanes[4].id })
  assert.equal(b.lanes[4].cards[0].checked, true)
  b = await run({ op: 'archive', card: '^a' })
  assert.equal(b.archived, 1)
  b = await run({ op: 'column', name: 'Extra' })
  b = await run({ op: 'rename', lane: b.lanes[5].id, name: 'Later' })
  b = await run({ op: 'shift', lane: b.lanes[5].id, by: -1 })
  assert.equal(b.lanes[4].name, 'Later')
  b = await run({ op: 'collapse', lane: b.lanes[4].id })
  assert.equal(b.lanes[4].collapsed, true)
  b = await run({ op: 'add', lane: b.lanes[4].id, body: 'New' })
  const card = b.lanes[4].cards[0].id
  b = await run({ op: 'edit', card, body: `Updated ${card}` })
  b = await run({ op: 'delete', card })
  b = await run({ op: 'remove', lane: b.lanes[4].id })
  assert.ok(b.standard)
  assert.equal(b.archived, 1)
})
