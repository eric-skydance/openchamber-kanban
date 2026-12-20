import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFile, readdir, rm } from 'node:fs/promises'
import { build } from 'esbuild'
import { unzipSync } from 'fflate'
import { parseManifestJson } from '@openchamber/sdk/schemas'
import { requestedGuestCapabilities } from '@openchamber/sdk'
import pkg from '../package.json' with { type: 'json' }

const folder = 'dist/openchamber-kanban'
const checker = 'dist/check.mjs'
try {
  await build({
    entryPoints: ['node_modules/@openchamber/sdk/scripts/check-guest.ts'],
    platform: 'node',
    bundle: true,
    format: 'esm',
    outfile: checker,
  })
  execFileSync(process.execPath, [checker, folder], { stdio: 'inherit' })
} finally {
  await rm(checker, { force: true })
}
const bytes = await readFile(folder + '.zip')
const unpacked = unzipSync(bytes)
const expected = [
  'THIRD-PARTY.txt',
  'icon.svg',
  'index.html',
  'package.json',
  'page.js',
  'service.js',
  'style.css',
]
assert.deepEqual(Object.keys(unpacked).sort(), expected)
assert.deepEqual((await readdir(folder)).sort(), expected)
for (const file of expected) {
  assert.ok(unpacked[file].length > 0)
  assert.ok((await readFile(`${folder}/${file}`)).equals(unpacked[file]))
  console.log(file, unpacked[file].length)
}
const manifestText = Buffer.from(unpacked['package.json']).toString()
const shipped = JSON.parse(manifestText)
assert.equal(shipped.version, pkg.version)
assert.equal(shipped.name, pkg.name)
assert.deepEqual(shipped.openchamber, pkg.openchamber)
const result = parseManifestJson(manifestText, {
  hostVersion: '2.10.2',
})
assert.ok(result.ok)
assert.equal(result.manifest.contributes.page.entry, 'index.html')
assert.equal(result.manifest.contributes.service.entry, 'service.js')
assert.equal(result.manifest.contributes.panel.entry, undefined)
assert.equal(result.manifest.contributes.panel.id, 'openchamber-kanban')
assert.deepEqual(requestedGuestCapabilities(result.manifest.contributes).toSorted(), [
  'service',
  'sessions',
])
console.log(shipped.name, shipped.version, 'page only; sessions + service')
console.log('SHA-256', createHash('sha256').update(bytes).digest('hex'))
