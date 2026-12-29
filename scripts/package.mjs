import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { zipSync, unzipSync } from 'fflate'
import assert from 'node:assert/strict'

const manifest = JSON.parse(await readFile('orca-plugin.json', 'utf8'))
const pkg = JSON.parse(await readFile('package.json', 'utf8'))
assert.equal(manifest.version, pkg.version)
const files = [
  'README.md',
  'orca-plugin.json',
  'src/panel.tsx',
  'worker/files.mjs',
  'worker/main.mjs',
  'worker/markdown.mjs',
  'worker/vault.mjs'
]
assert.ok(files.includes(manifest.main))
for (const panel of manifest.contributes.panels) assert.ok(files.includes(panel.entry))

const entries = {}
for (const file of files) entries[file] = await readFile(file)
// ZIP stores local calendar fields, so always use the same local midnight.
const bytes = zipSync(entries, { level: 9, mtime: new Date(2000, 0, 1) })
const extracted = unzipSync(bytes)
assert.deepEqual(Object.keys(extracted), files)
for (const file of files) assert.ok(entries[file].equals(extracted[file]))
const name = 'obsidian-vault-' + manifest.version + '.zip'
const checksum = createHash('sha256').update(bytes).digest('hex') + '  ' + name + '\n'
await mkdir('artifacts', { recursive: true })
await writeFile('artifacts/' + name, bytes)
await writeFile('artifacts/' + name + '.sha256', checksum)
process.stdout.write(checksum)
