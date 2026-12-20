import { spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

// Run only the published installer in a process with no filesystem visibility
// outside this checkout, and write permissions limited to a disposable store.
if (!process.env.KANBAN_INSTALL_TEST) {
  const sandbox = await mkdtemp(resolve('.proof/install-'))
  try {
    const child = spawnSync(
      process.execPath,
      [
        '--permission',
        `--allow-fs-read=${process.cwd()}`,
        `--allow-fs-write=${sandbox}`,
        'test/install.mjs',
      ],
      { stdio: 'inherit', env: { HOME: sandbox, TMPDIR: sandbox, KANBAN_INSTALL_TEST: sandbox } },
    )
    assert.equal(child.status, 0)
  } finally {
    await rm(sandbox, { recursive: true, force: true })
  }
} else {
  const { installGuestFromPath } = await import('../.proof/package/build/server/lib/guests/install.js')
  const { listInstalledGuests } = await import('../.proof/package/build/server/lib/guests/catalog.js')
  for (const mode of ['path', 'zip']) {
    const base = join(process.env.KANBAN_INSTALL_TEST, mode)
    await mkdir(base)
    const persistPath = join(base, 'extensions.json')
    const result = await installGuestFromPath(
      resolve('dist/openchamber-kanban' + (mode === 'path' ? '' : '.zip')),
      persistPath,
      { openchamberVersion: '2.10.2' },
    )
    assert.ok(result.ok, result.code)
    const guests = await listInstalledGuests({ persistPath })
    assert.equal(guests.length, 1)
    const [g] = guests
    assert.equal(g.id, 'openchamber-kanban')
    assert.equal(g.pageEntry, 'index.html')
    assert.equal(g.pageTitle, 'Kanban')
    assert.equal(g.entry, undefined)
    assert.equal(g.service.entry, 'service.js')
    assert.deepEqual(g.capabilityGrants, [])
    assert.deepEqual(result.guest.capabilities.requested.toSorted(), ['service', 'sessions'])
    console.log(`PASS @openchamber/web 2.10.2 isolated ${mode} install and catalog reload`)
  }
}
