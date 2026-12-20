import assert from 'node:assert/strict'
import test from 'node:test'
import { isGuestApproved, requestedGuestCapabilities } from '@openchamber/sdk'
import { parseManifestJson } from '@openchamber/sdk/schemas'
import pkg from '../package.json' with { type: 'json' }

function parse(extra = {}, hostVersion = '2.10.2') {
  const copy = structuredClone(pkg)
  Object.assign(copy.openchamber.contributes, extra)
  return parseManifestJson(JSON.stringify(copy), { hostVersion })
}

test('Kanban is one page with no panel entry and needs both grants', () => {
  const result = parse()
  assert.equal(result.ok, true, JSON.stringify(result))
  const { contributes } = result.manifest
  assert.deepEqual(contributes.page, { entry: 'index.html', title: 'Kanban' })
  assert.equal(contributes.panel.entry, undefined)
  const requested = requestedGuestCapabilities(contributes)
  assert.deepEqual(requested.toSorted(), ['service', 'sessions'])
  for (const granted of [[], ['sessions'], ['service'], requested]) {
    assert.equal(isGuestApproved({ requested, granted }), granted.length === 2)
  }
  assert.equal(parse({}, '2.10.1').ok, false)
  assert.equal(parse({ page: true }).ok, false)
  assert.equal(parse({ filesystem: ['${project}/**'] }).ok, false)
  const fixed = parse({ filesystem: ['/synthetic/*.md'] })
  assert.ok(requestedGuestCapabilities(fixed.manifest.contributes).includes('filesystem'))
})
