import test from 'node:test'
import assert from 'node:assert/strict'
import { defaults } from '../src/shared.ts'
import { initial } from '../src/header.ts'
import { applyEdit, edit, view } from '../src/markdown.ts'

const toggle = { op: 'toggle', card: '^parent' }
const card = '- [ ] Evaluate ^parent\n  - [x] Pass\n    - [x] Nested ^nested'
const source = initial('Example', defaults)
const board = (text) => view({ text, revision: 'test' })
for (const nl of ['\n', '\r\n'])
  test(`explicit toggle, nested gate, collapsed destination and exact reversible bytes ${JSON.stringify(nl)}`, () => {
    const cr = (s) => s.replaceAll('\n', nl)
    const start = cr(
      source.replace('## Verification', `## Verification\n\n${card}`).replace('## Done', '## Done | >'),
    )
    const incomplete = start.replace('[x] Nested', '[ ] Nested')
    assert.throws(() => edit(incomplete, toggle), /Finish all subtasks/)
    const parent = board(incomplete).lanes[3].cards[0]
    const ready = edit(incomplete, { ...toggle, at: parent.tasks[1].at })
    assert.equal(ready, start)
    assert.equal(board(ready).lanes[3].cards[0].checked, false)
    const complete = applyEdit(ready, toggle)
    assert.equal(
      complete.text,
      cr(source.replace('## Done', '## Done | >\n\n' + card.replace('[ ]', '[x]'))),
    )
    assert.equal(complete.focus, board(complete.text).lanes[4].id)
    const reopened = applyEdit(complete.text, toggle)
    assert.equal(reopened.text, start)
    assert.equal(reopened.focus, '^parent')
  })
test('mismatched parents repair in place, respecting blockers and ambiguity', () => {
  const legacy = source.replace('## Ready', '## Ready\n\n- [X] Evaluate ^parent')
  assert.equal(edit(legacy, toggle), legacy.replace('[X]', '[ ]'))
  const done = source.replace('## Done', '## Done\n\n' + card)
  assert.equal(edit(done, toggle), done.replace('[ ]', '[x]'))
  assert.throws(() => edit(done.replace('[x] Nested', '[ ] Nested'), toggle), /Finish all/)
  assert.throws(() => edit(legacy.replace('^parent', '^parent\n\n^list'), toggle), /Standalone block ID/)
  assert.throws(
    () =>
      edit(
        source.replace('## Inbox', '## Inbox\n\n' + card).replace('## Done', '## Done\n\n^unknown'),
        toggle,
      ),
    /Standalone block ID/,
  )
})
test('custom boards with a Done lane tick in place without moving a parent or changing children', () => {
  const custom = initial('Custom', ['Inbox', 'Done']).replace(
    '## Inbox',
    '## Inbox\n\n' + card.replace('[x] Nested', '[ ] Nested'),
  )
  const checked = edit(custom, toggle)
  assert.equal(checked, custom.replace('[ ] Evaluate', '[x] Evaluate'))
  assert.equal(edit(checked, toggle), custom)
})
