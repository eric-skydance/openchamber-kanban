import { build } from 'esbuild'
import { mkdir, readFile, writeFile, rm, readdir } from 'node:fs/promises'
import { zipSync } from 'fflate'
import pkg from '../package.json' with { type: 'json' }
const { name, version, type, openchamber } = pkg

const root = `dist/${name}`
await rm(root, { recursive: true, force: true })
await mkdir(root, { recursive: true })
const files = {
  'package.json': Buffer.from(JSON.stringify({ name, version, type, openchamber }, null, 2) + '\n'),
}
const dependencies = new Set()
for (const file of ['index.html', 'style.css', 'icon.svg']) files[file] = await readFile(`src/${file}`)
for (const [entry, platform] of [
  ['page.tsx', 'browser'],
  ['service.ts', 'node'],
]) {
  const { outputFiles, metafile } = await build({
    entryPoints: [`src/${entry}`],
    bundle: true,
    platform,
    format: platform === 'node' ? 'esm' : 'iife',
    banner:
      platform === 'node'
        ? { js: "import{createRequire}from'node:module';const require=createRequire(import.meta.url);" }
        : {},
    write: false,
    metafile: true,
    target: 'es2022',
    minify: true,
    legalComments: 'inline',
  })
  for (const file of Object.keys(metafile.inputs)) {
    const pkg = file.match(/^node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0]
    if (pkg) dependencies.add(pkg)
  }
  files[entry.split('.')[0] + '.js'] = outputFiles[0].contents
}
const notices = []
for (const path of [...dependencies].sort()) {
  const pkg = JSON.parse(await readFile(`${path}/package.json`, 'utf8'))
  const license = (await readdir(path)).find((file) => /^license(?:\.(?:txt|md))?$/i.test(file))
  notices.push(
    `${pkg.name} ${pkg.version} (${pkg.license})\n${license ? await readFile(`${path}/${license}`, 'utf8') : pkg.repository?.url || pkg.homepage}`,
  )
}
files['THIRD-PARTY.txt'] = Buffer.from(notices.join('\n\n'))
for (const [path, bytes] of Object.entries(files)) await writeFile(`${root}/${path}`, bytes)
await writeFile(`${root}.zip`, zipSync(files, { mtime: new Date(2020, 0, 1), level: 9 }))
