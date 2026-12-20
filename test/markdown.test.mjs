import test from 'node:test'
import assert from 'node:assert/strict'
import { edit, view } from '../src/markdown.ts'
import { initial, marker } from '../src/header.ts'
import { defaults } from '../src/shared.ts'
import { cardText } from '../src/card-text.ts'

const model = (text) => view({ text, revision: 'test' })
const lanes = (text) => model(text).lanes
const at = (s, n) => lanes(s)[n].id
const sample = `---
kanban-plugin: table
other: [3, "untouched"] # comment
---

# Intro
- preamble

\`\`\`md
## Decoy
- [ ] not active
\`\`\`

## Queue | >

- [ ] Same [[Page|label]] #tag ^one
  continuation
  - [x] child
    - [ ] grandchild ^nested
- [X] Same ^two
- plain

<!--
## Hidden
- hidden
-->

%% comment
## Hidden
- hidden
%%

## Later

***

## Archive

- [x] closed ^archive

%% kanban:settings
\`\`\`
{"kanban-plugin":"table"}
\`\`\`
## Fake
- nope
%%`

test('parsed markers, genuine headings and nested items only', () => {
  for (const type of ['board', 'basic', 'list', 'table'])
    assert.ok(marker(`---\nkanban-plugin: '${type}'\n---`))
  assert.equal(marker('---\nnested:\n  view: board\n---'), null)
  assert.equal(marker('---\nview: other\n---\nview: board'), null)
  assert.throws(() => marker('---\nview: board\nview: nope\n---'))
  const b = model(sample)
  assert.deepEqual(
    b.lanes.map((l) => l.name),
    ['Queue', 'Later'],
  )
  assert.equal(b.lanes[0].collapsed, true)
  assert.equal(b.archived, 1)
  const cards = b.lanes[0].cards
  assert.deepEqual(
    cards.map((c) => c.checked),
    [false, true, null],
  )
  assert.deepEqual(
    cards[0].tasks.map((t) => t.checked),
    [true, false],
  )
  assert.equal(cards[1].id, '^two')
})

for (const eol of ['\n', '\r\n'])
  test(`unchanged bytes around edits ${JSON.stringify(eol)}`, () => {
    const text = sample.replaceAll('\n', eol)
    const c = lanes(text)[0].cards[0]
    const edited = edit(text, { op: 'edit', card: c.id, body: c.body.replace('Same', 'Changed') })
    assert.equal(edited, text.replace('Same', 'Changed'))
    const toggled = edit(text, { op: 'toggle', card: c.id, at: c.tasks[1].at })
    assert.equal(toggled, text.replace('[ ] grandchild', '[x] grandchild'))
    const moved = edit(text, { op: 'move', card: c.id, lane: at(text, 1) })
    assert.equal(lanes(moved)[1].cards[0].body, c.body)
    assert.equal(moved.slice(moved.indexOf('***')), text.slice(text.indexOf('***')))
    assert.equal(moved.includes('<!--' + eol + '## Hidden'), true)
    assert.equal(moved.endsWith('\n'), false)
    assert.throws(() => edit(text, { op: 'edit', card: c.id, body: 'drop refs' }), /refs/)
    assert.throws(
      () => edit(text, { op: 'edit', card: '^two', body: 'Same ^two\n## Sneak' }),
      /Ambiguous/,
    )
  })
test('standard moves gate all descendants, never infer completion and clear on reopen', () => {
  let text = initial('Test', defaults).replace(
    '## Inbox',
    '## Inbox\n\n- [x] A ^a\n  - [x] B\n    - [ ] C',
  )
  const move = (n) => edit(text, { op: 'move', card: '^a', lane: at(text, n) })
  text = move(3)
  assert.equal(lanes(text)[3].cards[0].checked, false)
  assert.throws(() => move(4), /subtasks/)
  assert.throws(() => edit(text, { op: 'toggle', card: '^a' }), /Finish all subtasks/)
  text = edit(text, { op: 'toggle', card: '^a', at: lanes(text)[3].cards[0].tasks[1].at })
  assert.equal(lanes(text)[3].cards[0].checked, false)
  text = move(4)
  assert.equal(lanes(text)[4].cards[0].checked, true)
  text = move(1)
  assert.equal(lanes(text)[1].cards[0].checked, false)
  assert.throws(() => edit(text, { op: 'archive', card: '^a' }), /Done/)
})
test('custom lanes, new refs, reorder, columns, collapsed headings and delete', () => {
  let s = initial('Example', ['Next', 'Done'])
  const run = (cmd) => {
    s = edit(s, cmd)
  }
  for (let i = 0; i < 2; i++) run({ op: 'add', lane: at(s, 0), body: 'Duplicate\n- [ ] work' })
  const [a, b] = lanes(s)[0].cards
  assert.match(a.ref, /^\^k-[\da-f-]+$/)
  assert.notEqual(a.id, b.id)
  run({ op: 'move', card: b.id, lane: at(s, 0), before: a.id })
  assert.equal(lanes(s)[0].cards[0].id, b.id)
  run({ op: 'move', card: a.id, lane: at(s, 1) })
  assert.equal(lanes(s)[1].cards[0].checked, false)
  run({ op: 'toggle', card: a.id })
  assert.equal(lanes(s)[1].cards[0].checked, true)
  run({ op: 'collapse', lane: at(s, 1) })
  run({ op: 'rename', lane: at(s, 1), name: 'Past' })
  assert.match(s, /## Past \| >/)
  run({ op: 'shift', lane: at(s, 1), by: -1 })
  assert.equal(lanes(s)[0].name, 'Past')
  assert.throws(() => run({ op: 'remove', lane: at(s, 0) }))
  run({ op: 'delete', card: a.id })
  run({ op: 'remove', lane: at(s, 0) })
  run({ op: 'column', name: 'Next up' })
  assert.deepEqual(
    lanes(s).map((l) => l.name),
    ['Next', 'Next up'],
  )
  assert.ok(s.endsWith('\n'))
})
for (const nl of ['\n', '\r\n']) {
  test(`add and edit use the same ref-free multiline draft ${JSON.stringify(nl)}`, () => {
    const start = initial('Project', ['A', 'B']).replaceAll('\n', nl).trimEnd()
    const input = 'Start -> finish\n-> details\n- [ ] task\n  - [x] child'
    const added = edit(start, { op: 'add', lane: at(start, 0), body: input + '\n  \n' })
    const c = lanes(added)[0].cards[0]
    assert.equal(cardText(c).text, input)
    assert.deepEqual(
      c.tasks.map((t) => t.checked),
      [false, true],
    )
    const save = (body) => edit(added, { op: 'edit', card: c.id, draft: true, body })
    assert.equal(save(input + '\r\n\t\r\n'), added)
    assert.equal(
      save('Changed ->\nnew line\n- [x] revised\n'),
      added.replace(c.body, `Changed -> ${c.ref}${nl}  new line${nl}  - [x] revised`),
    )
    for (const invalid of ['\n ', 'Title ^different', 'Title\n- [ ] child ^id', '%%', '<!--'])
      assert.throws(() => save(invalid))
  })
}
test('title-only drafts preserve referenced descendants and whitespace, including duplicate parent IDs', () => {
  const source = sample.replace(' #tag ^one', ' #tag  ^two\t')
  const [parent, duplicate] = lanes(source)[0].cards
  const save = (card, body) => edit(source, { op: 'edit', card: card.id, draft: true, body })
  assert.equal(cardText(parent).text, 'Same [[Page|label]] #tag')
  assert.ok(cardText(parent).titleOnly)
  assert.equal(save(parent, 'Retitled\n'), source.replace('Same [[Page|label]] #tag', 'Retitled'))
  assert.throws(() => save(parent, 'Retitled\n- [ ] different'), /only the title/)
  assert.equal(save(duplicate, 'Changed'), source.replace('[X] Same', '[X] Changed'))
})
test('in-file archive goes before settings, keeps refs and children, no duplicate section', () => {
  assert.throws(() => edit(sample, { op: 'archive', card: '^one' }), /Finish/)
  const completed = sample.replaceAll('[ ]', '[x]')
  const existing = edit(completed, { op: 'archive', card: '^one' })
  assert.equal(model(existing).archived, 2)
  assert.equal(existing.match(/## Archive/g).length, 1)
  assert.match(existing, /## Archive\n\n- \[x\] Same .* \^one\n  continuation/)
  const text = sample.slice(0, sample.indexOf('***')) + sample.slice(sample.indexOf('%% kanban'))
  const out = edit(text, { op: 'archive', card: '^two' })
  assert.match(
    out,
    /\*\*\*\n\n## Archive\n\n- \[X\] Same \^two\n  <!-- kanban:from=Queue -->\n\n%% kanban:settings/,
  )
  assert.equal(model(out).archived, 1)
})
