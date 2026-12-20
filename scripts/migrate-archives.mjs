// Offline only. Run without --apply first. No migration endpoint in the guest.
import { createHash } from 'node:crypto'
import { link, lstat, mkdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Store } from '../src/access.ts'
import { marker, MAX } from '../src/header.ts'
import { refs } from '../src/card-text.ts'
import { archivedItem, edit, parse } from '../src/markdown.ts'
import { archive } from '../src/shared.ts'

const hash = (s) => createHash('sha256').update(s).digest('hex')
function check(ok, message) {
  if (!ok) throw Error(message)
}
function layout(doc) {
  return JSON.stringify(doc.lanes.map((l) => [l.name, l.collapsed, l.suffix, l.cards.map((c) => c.raw)]))
}

// Only handle the known sidecar format. Never silently drop free text,
// standalone IDs, unknown settings or extra lists outside the parsed lanes.
function legacyItems(text, active) {
  const old = parse(text)
  check(!old.notice && old.archiveHeading < 0 && old.lanes.length, 'Unexpected archive structure')
  const header = text.slice(0, marker(text))
  check(
    header.split(/\r?\n/).every((s) => !s || /^(---|(view|kanban-plugin): board)$/.test(s)),
    'Custom archive YAML requires review',
  )
  const intro = text.slice(header.length, old.lanes[0].start)
  check(
    intro
      .split(/\r?\n/)
      .every(
        (s) =>
          !s.trim() ||
          /^# .+ archive$/i.test(s) ||
          /^(Completed history from|Done cards moved off) \[\[.+board-archive\.mjs/.test(s),
      ),
    'Unrecognized archive preamble',
  )
  const settings = text.slice(old.tail).trim()
  if (settings) {
    const block = /^%% kanban:settings\r?\n```\r?\n([^\n]+)\n```\r?\n%%$/.exec(settings)
    check(
      block &&
        Object.keys(JSON.parse(block[1])).every((key) =>
          ['kanban-plugin', 'list-collapse'].includes(key),
        ),
      'Unexpected sidecar settings or trailing content',
    )
  }
  const items = []
  for (const lane of old.lanes) {
    check(!lane.issue && !lane.extra && !lane.suffix, 'Ambiguous archive list')
    check(
      active.lanes.filter((l) => l.name === lane.name).length === 1,
      'Missing or duplicate source list',
    )
    check(!active.standard || lane.name === 'Done', 'Unexpected workflow archive list')
    let pos = lane.headingEnd
    for (const c of lane.cards) {
      check(!text.slice(pos, c.start).trim(), 'Unparsed text between cards')
      check(
        c.checked && c.tasks.every((t) => t.checked) && !/\n[ \t]+[-+*] \[ \]/.test(c.raw),
        'Incomplete archived card',
      )
      items.push({ raw: c.raw, origin: active.standard ? undefined : lane.name })
      pos = c.end
    }
    check(!text.slice(pos, lane.end).trim(), 'Unparsed text at end of list')
  }
  return items
}

export function mergeArchive(name, original, sidecar) {
  const nl = original.includes('\r\n') ? '\r\n' : '\n'
  const initial = parse(original)
  check(
    !initial.notice && initial.archiveHeading < 0 && initial.lanes.length > 0,
    'Existing archive or ambiguous primary board',
  )
  const items = legacyItems(sidecar, initial)
  const ids = new Set(refs(original))
  for (const { raw } of items) {
    for (const ref of refs(raw)) {
      check(!ids.has(ref), 'Duplicate archive or cross-file block ID')
      ids.add(ref)
    }
  }
  const oldName = name.replace(/\.md$/i, '_done.md')
  let links = 0
  const canonical = (s) =>
    s.replace(
      /\[\[(?:kanban\/)?([^/#|\]\n]+_done\.md)(#\^[\w-]+)?(\|[^\]\n]*)?\]\]/gi,
      (_, file, ref, label) => {
        check(file === oldName, 'Cross-board archive link needs explicit mapping')
        if (ref)
          check(
            items.filter((c) => refs(c.raw.split('\n')[0])[0] === ref.slice(1)).length === 1,
            'Archive link target missing or ambiguous',
          )
        links++
        return `[[${name}${ref || '#Archive'}${label || ''}]]`
      },
    )
  const active = canonical(original)
  const doc = parse(active)
  const moved = items.map(({ raw, origin }) => ({ raw: canonical(raw), origin }))
  // Some boards have a final batch of active cards *after* their settings.
  // Move only the intact settings block. Verify every active item below.
  const tail = active.slice(doc.tail)
  const settings = tail.match(/^ {0,3}%%\s*kanban:settings[\s\S]*?^%%[ \t]*(?:\r?\n|$)/im)?.[0] ?? ''
  check(!tail || (settings && tail.startsWith(settings)), 'Unknown settings layout')
  const trailing = tail.slice(settings.length)
  const before = active.slice(0, doc.tail) + trailing
  const gap = before.endsWith(nl + nl) ? '' : before.endsWith(nl) ? nl : nl + nl
  const block = moved.map((c) => archivedItem(c.raw, c.origin, nl)).join(nl)
  const text =
    before +
    gap +
    `***${nl}${nl}## Archive` +
    (block ? nl + nl + block : '') +
    (settings ? nl + nl + settings : active.endsWith(nl) ? nl : '')
  check(!/_done\.md/i.test(text), 'Unmapped companion link')
  check(Buffer.byteLength(text) <= MAX, 'Combined board too large')
  const result = parse(text)
  check(
    !result.notice && result.standard === initial.standard && layout(doc) === layout(result),
    'Active lanes or cards changed',
  )
  check(
    result.archiveCards.length === moved.length &&
      result.archiveCards.every(
        (c, i) => !c.issue && c.raw === moved[i].raw && c.origin === moved[i].origin,
      ),
    'Archive text, order or origin mismatch',
  )
  check(
    text.endsWith(settings) && text.endsWith('\n') === original.endsWith('\n'),
    'Settings or EOF changed',
  )
  // Rehearse each restore independently, including offset-addressed cards.
  for (const c of result.archiveCards) {
    const lane = result.lanes.find((l) => l.name === (c.origin ?? 'Done'))
    const restored = parse(edit(text, { op: 'restore', card: c.id, lane: lane.id }))
    check(
      restored.lanes.find((l) => l.name === lane.name).cards.at(-1).raw === c.raw,
      'Restoring would change card bytes',
    )
  }
  return { text, count: moved.length, links, movedSettings: !!trailing.trim() }
}

export async function planMigration(store) {
  const plans = []
  for (const p of await store.projects()) {
    const { binding, files, warnings } = await store.scan(p)
    check(!warnings.some((w) => /_done\.md:/i.test(w)), 'Unreadable sidecar')
    for (const file of files.filter(archive)) {
      const name = file.replace(/_done\.md$/i, '.md')
      check(files.includes(name), `No primary board for ${file}`)
      const target = { ...p, binding, name }
      const legacy = { ...target, name: file }
      const primary = await store.read(target)
      const old = await store.read(legacy)
      const result = mergeArchive(name, primary.text, old.text)
      plans.push({ target, legacy, primary, old, ...result })
    }
  }
  const manifest = plans.map(
    ({ target, legacy, primary, old, text, count, links, movedSettings }, i) => ({
      index: i,
      primary: join(target.directory, target.name),
      sidecar: join(legacy.directory, legacy.name),
      before: hash(primary.text),
      archived: hash(old.text),
      after: hash(text),
      mode: primary.mode,
      sidecarMode: old.mode,
      count,
      links,
      movedSettings,
    }),
  )
  const token = hash(
    JSON.stringify([manifest, plans.map((p) => [p.target.binding, p.primary.revision, p.old.revision])]),
  )
  return { plans, manifest, token }
}

export async function applyMigration(store, plan, token, backup) {
  const { plans, manifest } = plan
  check(token === plan.token && plans.length, 'Plan changed or empty. Review a fresh dry run.')
  check(isAbsolute(backup), 'Use an absolute backup directory')
  await mkdir(backup, { mode: 0o700 })
  check((await realpath(backup)) === backup, 'Backup directory must be canonical')
  const put = async (name, text) => {
    const path = join(backup, name)
    await writeFile(path, text, { flag: 'wx', mode: 0o600, flush: true })
    check((await readFile(path, 'utf8')) === text, 'Backup verification failed')
  }
  await put('manifest.json', JSON.stringify(manifest, null, 2) + '\n')
  for (const [i, p] of plans.entries()) {
    await put(`${i}.primary`, p.primary.text)
    await put(`${i}.sidecar`, p.old.text)
    check(
      (await lstat(p.target.directory)).dev === (await lstat(backup)).dev,
      'Backup on another volume',
    )
  }
  const saved = [],
    retired = []
  const unchanged = async (t, file) => {
    const current = await store.read(t)
    check(current.revision === file.revision && current.text === file.text, 'Source changed. Stop.')
  }
  try {
    for (const p of plans) {
      await unchanged(p.legacy, p.old)
      await unchanged(p.target, p.primary)
    }
    for (const p of plans) {
      const file = await store.save(p.target, { revision: p.primary.revision, change: () => p.text })
      saved.push({ p, file })
      check(file.text === p.text && file.mode === p.primary.mode, 'Canonical verification failed')
    }
    // Retire by rename into private recovery storage, only after *all* writes passed.
    for (const [i, { p, file }] of saved.entries()) {
      await unchanged(p.target, file)
      await unchanged(p.legacy, p.old)
      const path = join(backup, `${i}.retired`)
      await rename(manifest[i].sidecar, path)
      retired.push({ path, original: manifest[i].sidecar })
      check((await readFile(path, 'utf8')) === p.old.text, 'Sidecar changed during retirement')
    }
    for (const { p, file } of saved) await unchanged(p.target, file)
    await put('complete', token + '\n')
  } catch (error) {
    const failures = []
    for (const { path, original } of retired.reverse()) {
      try {
        await link(path, original) // exclusive: never overwrite a concurrent edit
        await unlink(path)
      } catch (e) {
        failures.push(e)
      }
    }
    for (const { p, file } of saved.reverse()) {
      try {
        await store.save(p.target, { revision: file.revision, change: () => p.primary.text })
      } catch (e) {
        failures.push(e)
      }
    }
    if (failures.length) throw new AggregateError([error, ...failures], `Review backups in ${backup}`)
    throw error
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [dir, flag, token, backup] = process.argv.slice(2)
  check(
    dir && (!flag || (flag === '--apply' && token && backup)),
    'Usage: node scripts/migrate-archives.mjs DATA_DIR [--apply DIGEST BACKUP_DIR]',
  )
  const store = new Store(resolve(dir))
  const plan = await planMigration(store)
  for (const { target, count, links, movedSettings } of plan.plans)
    console.log(target.name, { count, links, movedSettings })
  if (!flag) console.log('Dry run only:', plan.token)
  else {
    await applyMigration(store, plan, token, backup)
    console.log('Verified and retired', plan.plans.length, 'sidecars. Recovery:', backup)
  }
}
