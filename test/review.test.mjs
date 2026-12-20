import assert from 'node:assert/strict'
import test from 'node:test'
import { initial } from '../src/header.ts'
import { columns, defaults } from '../src/shared.ts'
import { applyEdit, edit, view } from '../src/markdown.ts'

const header = '---\nview: board\n---\n'
const lanes = (text) => view({ text, revision: 'current' }).lanes
const workflow = initial('Test', defaults)

test('defaults, creation, add and rename reject block ID tokens before writing a heading', () => {
  const lane = lanes(workflow)[0].id
  for (const name of [
    'Archive ^id',
    'Queue ^id',
    '^bare',
    '  ^a-B_2  ',
    'Queue\t^ref',
    '^ref first',
    'A  ^tag\tB',
    'A\u00a0^id',
  ]) {
    assert.throws(() => columns([name, 'Queue']), /Remove \^ref/)
    assert.throws(() => initial('Test', [name, 'Queue']), /Remove \^ref/)
    assert.throws(() => edit(workflow, { op: 'column', name }), /Remove \^ref/)
    assert.throws(() => edit(workflow, { op: 'rename', lane, name }), /Remove \^ref/)
  }
})

test('accepted defaults round-trip to the exact distinct editable lanes with LF and CRLF', () => {
  for (const names of [defaults, ['Queue', 'Queue^id', 'Plan A', 'x^2', 'Review – café'], ['A ^ B']]) {
    for (const eol of ['\n', '\r\n']) {
      const text = initial('Trial', names).replaceAll('\n', eol)
      const board = view({ text, revision: 'current' })
      assert.equal(board.notice, '')
      assert.deepEqual(
        board.lanes.map((l) => l.name),
        names,
      )
      assert.equal(new Set(board.lanes.map((l) => l.name)).size, names.length)
      for (const lane of board.lanes) {
        assert.equal(lane.issue, '')
        assert.equal(
          edit(text, { op: 'rename', lane: lane.id, name: 'Waiting' }),
          text.replace(`## ${lane.name}${eol}`, `## Waiting${eol}`),
        )
      }
    }
  }
})

test('fenced delimiters before, inside and after a standalone comment are opaque at any depth', () => {
  for (const fence of ['```md\n%%\n```', '- example\n  ~~~\n  %%\n  ~~~']) {
    const text =
      header +
      `${fence}\n\n%%\n## Hidden\n- [ ] Classified ^secret\n\n${fence}\n\n## Still hidden\n- [ ] Nope\n%%\n\n${fence}\n\n## Visible\n- [ ] real ^real\n\n%% kanban:settings\n\`\`\`\n%%\n\`\`\`\n## Fake\n- nope\n%%\n`
    assert.deepEqual(
      lanes(text).map((l) => [l.name, l.cards.map((c) => c.id)]),
      [['Visible', ['^real']]],
    )
    assert.throws(() => edit(text, { op: 'delete', card: '^secret' }), /not found/)
    assert.equal(
      edit(text, { op: 'edit', card: '^real', body: 'approved ^real' }),
      text.replace('real ^real', 'approved ^real'),
    )
  }
})

test('heading metadata survives rename, collapse and reorder; removal cannot discard it', () => {
  for (const metadata of ['<!-- preserve -->', '%% keep %%', '^head-id', '<!-- keep -->  ^id']) {
    const s = header + `## Empty  ${metadata}\n\n## Next\n`
    const lane = lanes(s)[0].id
    assert.equal(edit(s, { op: 'rename', lane, name: 'Waiting' }), s.replace('Empty', 'Waiting'))
    assert.equal(edit(s, { op: 'collapse', lane }), s.replace('Empty', 'Empty | >'))
    assert.equal(edit(s, { op: 'shift', lane, by: 1 }), header + `## Next\n\n## Empty  ${metadata}\n`)
    assert.throws(() => edit(s, { op: 'remove', lane }), /heading metadata/)
  }
})

test('standalone block IDs lock uncertain owners and parent or descendant refs cannot be reassigned', () => {
  const text = header + '## Tasks\n- [ ] task\n\n^task\n\n## Other\n'
  const [tasks, other] = lanes(text)
  const card = tasks.cards[0].id
  assert.match(tasks.issue, /Standalone block ID/)
  for (const op of ['move', 'delete', 'archive'])
    assert.throws(() => edit(text, { op, card, lane: other.id }), /Standalone block ID/)
  const parent = header + '## Tasks\n- [ ] task ^id\n  - [ ] child\n\n## Other\n'
  assert.throws(
    () => edit(parent, { op: 'edit', card: '^id', body: 'task\n  - [ ] child ^id' }),
    /original owners/,
  )
  const nested = parent.replace('child', 'child ^child\n  - [ ] second')
  assert.throws(
    () =>
      edit(nested, { op: 'edit', card: '^id', body: 'task ^id\n  - [ ] child\n  - [ ] second ^child' }),
    /Nested/,
  )
  const moved = edit(nested, { op: 'move', card: '^id', lane: lanes(nested)[1].id })
  assert.equal(
    moved,
    header + '## Tasks\n\n## Other\n\n- [ ] task ^id\n  - [ ] child ^child\n  - [ ] second\n',
  )
  const archived = edit(nested.replaceAll('[ ]', '[x]'), { op: 'archive', card: '^id' })
  assert.equal(
    archived,
    header +
      '## Tasks\n\n## Other\n\n***\n\n## Archive\n\n- [x] task ^id\n  - [x] child ^child\n  - [x] second\n  <!-- kanban:from=Tasks -->\n',
  )
})

test('independent repairs and unrelated changes work with multiple legacy incomplete Done cards', () => {
  const text = workflow.replace(
    '## Done',
    '## Done | >\n\n- [x] A ^a\n  - [ ] pending\n- [x] B ^b\n  - [ ] pending',
  )
  const board = lanes(text)
  assert.equal(edit(text, { op: 'collapse', lane: board[4].id }), text.replace(' | >', ''))
  const added = edit(text, { op: 'add', lane: board[0].id, body: 'New' })
  assert.equal(added.replace(/\n\n- \[ \] New \^k-[a-f0-9-]+/, ''), text)
  for (const c of board[4].cards) {
    const reopened = edit(text, { op: 'move', card: c.id, lane: board[3].id })
    const raw = `- [x] ${c.body}\n`
    assert.equal(
      reopened,
      text
        .replace(raw, '')
        .replace('## Verification\n', `## Verification\n\n${raw.replace('[x]', '[ ]')}`),
    )
    assert.throws(
      () => edit(reopened, { op: 'move', card: c.id, lane: lanes(reopened)[4].id }),
      /Finish all/,
    )
    const fixed = edit(text, { op: 'toggle', card: c.id, at: c.tasks[0].at })
    assert.equal(fixed, text.replace(raw, raw.replace('[ ]', '[x]')))
    assert.throws(() => edit(fixed, { op: 'toggle', card: c.id, at: c.tasks[0].at }), /Reopen/)
  }
})

test('body edits cannot change parent checkbox semantics and empty boxes keep a separator', () => {
  for (const base of [workflow, initial('Custom', ['Verification', 'Accepted'])]) {
    const source = base.replace('## Verification', '## Verification\n\n- task ^id\n  - [ ] child')
    for (const prefix of [' [x] ', '\t[X]\t', '  [ ] ', '[x] '])
      assert.throws(
        () => edit(source, { op: 'edit', card: '^id', body: prefix + 'task ^id\n  - [ ] child' }),
        /completion|Ambiguous/,
      )
    for (const box of ['[ ]', '[X]', '[x]']) {
      const s = base.replace('## Verification', `## Verification\n\n- ${box}`)
      const card = lanes(s).find((l) => l.name === 'Verification').cards[0]
      const result = edit(s, { op: 'edit', card: card.id, body: 'replace' })
      assert.equal(result, s.replace(box, box + ' replace'))
      assert.equal(lanes(result).find((l) => l.name === 'Verification').cards[0].checked, box !== '[ ]')
    }
  }
})

test('post-edit target follows the exact moved object, including duplicate unreferenced cards', () => {
  const s = header + '## A\n- same\n- same\n- third\n\n## B\n- fourth\n'
  const [a, b] = lanes(s)
  const result = applyEdit(s, { op: 'move', card: a.cards[0].id, lane: b.id })
  assert.equal(result.text, header + '## A\n- same\n- third\n\n## B\n- fourth\n- same\n')
  assert.equal(result.focus, lanes(result.text)[1].cards[1].id)
  assert.notEqual(result.focus, a.cards[0].id)
})
