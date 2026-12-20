// Exact npm release modules, synthetic workspace responder. No running app.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, realpath, readFile, writeFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { guestWorkspaceSnapshotSchema } from '@openchamber/sdk/schemas'
import { guestWorkspaceCalls } from '../node_modules/@openchamber/sdk/dist/workspace-client.js'
import { runGuestFileOperation } from '../.proof/package/build/server/lib/guests/files.js'
import web from '../.proof/package/package.json' with { type: 'json' }
import sdk from '../node_modules/@openchamber/sdk/package.json' with { type: 'json' }

test('2.10.2 workspace request, released file grants and two explicitly configured primaries', async (t) => {
  assert.equal(web.version, '2.10.2')
  assert.equal(sdk.version, web.version)
  const base = await mkdtemp(resolve('.proof', 'projects-'))
  const cwd = process.cwd()
  t.after(async () => {
    process.chdir(cwd)
    await rm(base, { recursive: true, force: true })
  })
  const [a, b, worktree] = ['repo', 'repo/subproject', 'checkout'].map((n) => join(base, n))
  const source = (name) => `---\nview: board\n---\n\n## ${name}\n`
  for (const [path, title] of [
    [a, 'A'],
    [b, 'B'],
    [worktree, 'Decoy'],
  ]) {
    await mkdir(path)
    await writeFile(join(path, 'sample.md'), source(title), { flag: 'wx' })
  }
  process.chdir(worktree)
  const client = guestWorkspaceCalls(
    async (message) => {
      assert.equal(message.type, 'workspace-read')
      assert.deepEqual(message.payload, { kind: 'projects' })
      return guestWorkspaceSnapshotSchema.parse({
        kind: 'projects',
        state: 'ready',
        projects: [a, b].map((directory, i) => ({ id: `p${i}`, name: 'Example', directory })),
      })
    },
    () => 'proof',
    assert.fail,
    assert.fail,
  )
  const { projects } = await client.listProjects()
  const file = (path, grants, patterns = []) =>
    runGuestFileOperation({
      op: 'read',
      path,
      projectDirectory: worktree,
      grants,
      patterns,
      homeDir: base,
    })
  assert.equal((await file('sample.md', ['files'])).result.content, source('Decoy'))
  const fixed = [join(a, '*.md')]
  for (const { directory } of projects) {
    const path = join(directory, 'sample.md')
    assert.equal((await file(path, ['files'])).code, 'NOT_GRANTED')
    const response = await file(path, ['filesystem'], fixed)
    if (directory === a) assert.equal(response.result.content, source('A'))
    else assert.equal(response.code, 'BAD_PATH')
  }
  // Minimal authority demonstration, not the product's persistence implementation.
  const configured = new Map([
    ['p0', a],
    ['p1', b],
  ])
  async function readSample({ id, directory }) {
    const root = configured.get(id)
    if (!root || root !== directory || (await realpath(root)) !== root) throw Error('untrusted')
    return readFile(join(root, 'sample.md'), 'utf8')
  }
  assert.deepEqual(await Promise.all(projects.map(readSample)), [source('A'), source('B')])
  await assert.rejects(readSample({ id: 'p0', directory: worktree }), /untrusted/)
  await assert.rejects(readSample({ id: 'p2', directory: a }), /untrusted/)
})
