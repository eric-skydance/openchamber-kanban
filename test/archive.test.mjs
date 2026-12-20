import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/access.ts'
import { initial } from '../src/header.ts'
import { defaults } from '../src/shared.ts'
import { destination } from '../src/links.ts'
import { edit, parse } from '../src/markdown.ts'
import { applyMigration, mergeArchive, planMigration } from '../scripts/migrate-archives.mjs'

const header = '---\nview: board\n---\n\n'
const settings = '%% kanban:settings\n```\n{"kanban-plugin":"board"}\n```\n%%'
const done = '- [X] Complete · archived 2026-10-10 ^id\n  - [x] Child ^child'

for (const nl of ['\n', '\r\n']) {
  test(`restore keeps the exact task subtree and stable spacing ${JSON.stringify(nl)}`, () => {
    for (const end of ['', '\n', `\n\n${settings}`]) {
      for (const columns of [defaults, ['**A/B**', 'C -- D']]) {
        const source = (initial('Test', columns).trimEnd() + '\n\n' + done + end).replaceAll('\n', nl)
        const cycle = (text) => {
          const history = edit(text, { op: 'archive', card: '^id' })
          const doc = parse(history)
          const card = doc.archiveCards[0]
          assert.equal(card.raw, done.replaceAll('\n', nl))
          assert.equal(card.origin, doc.standard ? undefined : 'C -- D')
          assert.throws(() => edit(history, { op: 'toggle', card: '^id' }), /not found/)
          if (doc.standard)
            assert.throws(
              () => edit(history, { op: 'restore', card: '^id', lane: doc.lanes[0].id }),
              /Done/,
            )
          const restored = edit(history, { op: 'restore', card: '^id', lane: doc.lanes.at(-1).id })
          assert.equal(parse(restored).lanes.at(-1).cards[0].raw, card.raw)
          assert.equal(restored.endsWith('\n'), source.endsWith('\n'))
          return restored
        }
        const once = cycle(source)
        assert.equal(cycle(once), once)
      }
    }
  })
}

test('migration retains unlabeled duplicates, list origins, settings and trailing active cards', () => {
  const primary = header + '## A\n\n## B\n\n- [ ] Current ^now\n\n' + settings + '\n- [ ] Later ^later\n'
  const sidecar = header + '## A\n\n- [x] Similar\n\n## B\n\n- [x] Similar\n' + done
  const { text } = mergeArchive('Plan.md', primary, sidecar)
  const doc = parse(text)
  assert.equal(doc.lanes.at(-1).cards.length, 2)
  assert.ok(text.endsWith(settings + '\n'))
  assert.deepEqual(
    doc.archiveCards.map((c) => c.origin),
    ['A', 'B', 'B'],
  )
  const restored = parse(
    edit(text, {
      op: 'restore',
      card: doc.archiveCards[1].id,
      lane: doc.lanes[1].id,
    }),
  )
  assert.deepEqual(
    restored.archiveCards.map((c) => c.origin),
    ['A', 'B'],
  )
  assert.equal(restored.lanes[1].cards.at(-1).raw, '- [x] Similar')
  assert.equal(restored.archiveCards.at(-1).raw, done)
  for (const bad of [
    sidecar.replace('^id', '^now'),
    sidecar.replace('[x] Child', '[ ] Child'),
    sidecar.replace('## A', '## Missing'),
    sidecar + '\n\nImportant prose',
  ])
    assert.throws(() => mergeArchive('Plan.md', primary, bad))
  assert.throws(() => mergeArchive('Plan.md', text, sidecar), /Existing archive/)
})

test('legacy archive URLs prefer actual companions, then canonical board anchors', () => {
  const p = { directory: '/project', files: ['Plan.md', 'Plan_done.md'] }
  const resolve = (href, wiki) => destination({ href, wiki }, p, 'Plan.md', [p])
  assert.equal(resolve('kanban/Plan_done#^id', true).path, 'Plan_done.md')
  p.files.pop()
  assert.deepEqual(resolve('kanban/Plan_done#^id', true), {
    project: p,
    path: 'Plan.md',
    fragment: '^id',
  })
  assert.deepEqual(resolve('Plan_done.md', false), { project: p, path: 'Plan.md', fragment: 'archive' })
})

test('migration guards revisions, rolls back a failed batch, backs up both originals and is one-shot', async (t) => {
  const dir = await mkdtemp(join(await realpath(tmpdir()), 'kanban-migration-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const root = join(dir, 'project')
  await mkdir(root)
  const store = new Store(dir)
  await writeFile(store.configPath, JSON.stringify({ projects: [{ id: 'demo', directory: root }] }))
  const primary = initial('Demo', defaults).replace(
    '## Inbox',
    '## Inbox\n\n- [ ] [[kanban/A_done.md#^id|See]] ^active',
  )
  const archive = header + '## Done\n\n' + done + '\n'
  for (const name of ['A', 'B']) {
    await writeFile(join(root, `${name}.md`), primary.replace('A_done', `${name}_done`))
    await writeFile(join(root, `${name}_done.md`), archive)
  }
  const dry = await planMigration(store)
  const source = join(root, 'A.md')
  assert.equal(await readFile(source, 'utf8'), primary)
  await writeFile(source, primary + '\n')
  await assert.rejects(applyMigration(store, dry, dry.token, join(dir, 'stale')), /changed/)
  assert.equal(await readFile(source, 'utf8'), primary + '\n')
  const save = store.save.bind(store)
  store.save = async (target, op) => {
    if (target.name === 'B.md') throw Error('Interrupted')
    return save(target, op)
  }
  const interrupted = await planMigration(store)
  await assert.rejects(
    applyMigration(store, interrupted, interrupted.token, join(dir, 'recovery')),
    /Interrupted/,
  )
  assert.equal(await readFile(source, 'utf8'), primary + '\n')
  store.save = save
  const fresh = await planMigration(store)
  const backup = join(dir, 'backup')
  await applyMigration(store, fresh, fresh.token, backup)
  assert.equal(await readFile(join(backup, '0.primary'), 'utf8'), primary + '\n')
  assert.equal(await readFile(join(backup, '0.sidecar'), 'utf8'), archive)
  assert.equal(await readFile(join(backup, '0.retired'), 'utf8'), archive)
  assert.match(await readFile(source, 'utf8'), /\[\[A\.md#\^id\|See\]\]/)
  assert.equal((await planMigration(store)).plans.length, 0)
})
