import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/access.ts'
import { anchorLine, destination, parts, webUrl } from '../src/links.ts'
import { preview } from '../src/preview.ts'

test('labels retain destinations, skip literal examples and keep sentence punctuation outside URLs', () => {
  const tokens = parts(
    '`[code](docs/a.md)` ![image](img.png) ![[embed]] [bad](javascript:alert(1)) ' +
      '[web](https://example.com/a_(b)) [[folder/page#Section|Details]] https://example.com/end.',
  )
  assert.deepEqual(
    tokens.filter((p) => p.link),
    [
      { text: 'web', link: { href: 'https://example.com/a_(b)', wiki: false } },
      { text: 'Details', link: { href: 'folder/page#Section', wiki: true } },
      { text: 'https://example.com/end', link: { href: 'https://example.com/end', wiki: false } },
    ],
  )
  assert.equal(tokens.at(-1).text, '.')
  assert.equal(webUrl('HTTPS://example.com'), 'https://example.com/')
  for (const bad of ['file:///a.md', 'data:,oops', 'https://user@example.com', 'javascript:void(0)'])
    assert.equal(webUrl(bad), undefined)
})

test('local links use the owning project, legacy aliases and unique board matches', () => {
  const source = { directory: '/work/main', files: ['One.md'] }
  const sibling = { directory: '/work/two', files: ['Two_done.md'] }
  const roots = [source, { directory: '/work' }, sibling]
  const resolve = (href, wiki = false) => destination({ href, wiki }, source, 'One.md', roots)
  const expected = { project: sibling, path: 'docs/A B.md', fragment: 'Hello' }
  for (const href of ['file:///work/two/docs/A%20B.md#Hello', '../two/docs/A%20B.md#Hello'])
    assert.deepEqual(resolve(href), expected)
  for (const href of ['two-docs/docs/A B.md#Hello', 'two/A B#Hello'])
    assert.deepEqual(resolve(href, true), expected)
  assert.deepEqual(resolve('#^local'), { project: source, path: 'One.md', fragment: '^local' })
  assert.deepEqual(resolve('kanban/Two_done#^id', true), {
    project: sibling,
    path: 'Two_done.md',
    fragment: '^id',
  })
  roots.push({ directory: '/other/two', files: ['Two_done.md'] })
  for (const bad of [
    'two/A',
    'kanban/Two_done#^id',
    '//host/share',
    '/other/.private/file.md',
    'file://remote/path.md',
    'docs/%2e%2e/out.md',
    'file:///unrelated/doc.md',
    'docs/%zz',
  ])
    assert.equal(resolve(bad, true), undefined)
  const text = '# First\n\n## Check: **this** - now\n\n- [ ] Note ^abc'
  for (const anchor of ['Check: this - now', 'check-this---now'])
    assert.equal(anchorLine(text, anchor), 2)
  assert.equal(anchorLine(text, '^abc'), 4)
  assert.equal(anchorLine(text, 'lost'), -1)
})

test('preview requires a saved link, exact revision, both project bindings and separate destination grant', async (t) => {
  const base = await mkdtemp(join(await realpath(tmpdir()), 'kanban-links-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const source = { id: 'a', directory: join(base, 'one') }
  const dest = { id: 'b', directory: join(base, 'two') }
  const store = new Store(base)
  const grants = join(base, 'linked-documents.json')
  await mkdir(source.directory)
  await mkdir(join(dest.directory, 'docs'), { recursive: true })
  await writeFile(store.configPath, JSON.stringify({ projects: [source, dest] }))
  const href = '../two/docs/Guide.md#Usage'
  const name = 'Plan.md'
  const board = `---\nview: board\n---\n## A\n- [ ] [Read](${href}) [Other](../two/docs/redirect/Guide.md) [Private](../two/config.json) ^id\n  ~~~\n  [Example](../two/docs/Guide.md)\n  ~~~\n`
  const file = join(source.directory, name)
  await writeFile(file, board)
  const text = '# Usage\n\nExample'
  await writeFile(join(dest.directory, 'docs', 'Guide.md'), text)
  await symlink(join(dest.directory, 'docs'), join(dest.directory, 'docs', 'redirect'))
  const target = { ...source, name, binding: (await store.scan(source)).binding }
  const destinationBinding = (await store.scan(dest)).binding
  const { revision } = await store.read(target)
  const req = { ...target, revision, card: '^id', href, wiki: false, destinationBinding }
  await assert.rejects(preview(store, req), /previews are off/)
  await writeFile(grants, JSON.stringify({ projects: [dest] }))
  assert.deepEqual(await preview(store, req), { text })
  for (const changed of [
    { card: '^other' },
    { wiki: true },
    { href: '../two/docs/Unlinked.md' },
    { href: '../two/docs/Guide.md' },
    { binding: destinationBinding },
    { destinationBinding: target.binding },
    { href: '../two/docs/redirect/Guide.md' },
    { href: '../two/config.json' },
  ])
    await assert.rejects(preview(store, { ...req, ...changed }))
  await writeFile(file, board.replace('Read', 'Updated'))
  await assert.rejects(preview(store, req), /Board changed/)
  await writeFile(store.configPath, JSON.stringify({ projects: [source] }))
  await assert.rejects(preview(store, { ...req, revision: (await store.read(target)).revision }))
})
