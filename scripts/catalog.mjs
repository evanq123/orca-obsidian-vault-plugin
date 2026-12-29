import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const manifest = JSON.parse(readFileSync('orca-plugin.json'))
const { version, id } = manifest
const repo = process.env.GITHUB_REPOSITORY
assert.equal(repo, 'evanq123/orca-obsidian-vault-plugin')
assert.equal(id, 'obsidian-vault')
assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/)
assert.equal(process.env.TAG, 'v' + version)
assert.equal(JSON.parse(readFileSync('package.json')).version, version)
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
assert.equal(process.env.GITHUB_SHA, commit)

// Run on a clean checkout before npm ci. Match Orca's length-framed tree hash
// and compare it to the independent release-entry review before publishing.
const hash = createHash('sha256').update('orca-plugin-tree-v1\0')
function append(bytes) {
  const length = Buffer.alloc(8)
  length.writeBigUInt64BE(BigInt(bytes.length))
  hash.update(length).update(bytes)
}
function walk(dir) {
  for (const entry of readdirSync(dir || '.', { withFileTypes: true }).sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0
  )) {
    if (!dir && entry.name === '.git') continue
    const name = join(dir, entry.name)
    if (entry.isDirectory()) walk(name)
    else {
      assert.ok(entry.isFile())
      append(Buffer.from(name.replaceAll('\\', '/')))
      append(readFileSync(name))
    }
  }
}
walk('')
const contentHash = hash.digest('hex')
assert.equal(contentHash, process.env.REVIEWED_HASH)
const owner = repo.split('/')[0]
const file = 'orca-catalog.json'
const previous = existsSync(file) ? JSON.parse(readFileSync(file)) : null
const key = owner + '.' + id
if (previous) {
  assert.equal(previous.plugins.length, 1)
  assert.equal(previous.plugins[0].id, key)
}
const releases = previous?.plugins[0].releases ?? []
for (const release of releases) {
  const parts = release.version.split('.').map(Number)
  const diff = version
    .split('.')
    .map((n, i) => Number(n) - parts[i])
    .find((n) => n !== 0)
  assert.ok(diff > 0, 'Increase the version before publishing')
}
assert.match(manifest.engines.orca, /^>=\d+\.\d+\.\d+$/)
assert.deepEqual(Object.keys(manifest.contributes).sort(), ['panels', 'settings'])
const entry = {
  version,
  commit,
  contentHash,
  execution: manifest.execution,
  minimumOrca: manifest.engines.orca.slice(2),
  name: manifest.name,
  contributes: manifest.contributes.panels.map(({ title }) => ({ kind: 'panels', name: title })),
  capabilities: manifest.capabilities.map(({ kind }) => kind)
}
const catalog = {
  catalogVersion: 2,
  name: 'Obsidian Vault for Orca',
  owner,
  plugins: [
    {
      id: key,
      source: { kind: 'git', url: 'https://github.com/' + repo + '.git', ref: 'main' },
      description: manifest.description,
      categories: ['productivity'],
      releases: [entry, ...releases]
    }
  ]
}
writeFileSync(file, JSON.stringify(catalog, null, 2) + '\n')
