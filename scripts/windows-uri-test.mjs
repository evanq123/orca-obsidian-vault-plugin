// Run only in the disposable Windows job. The job installs a temporary handler
// after this script checks the missing-handler fallback.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import activate from '../worker/main.mjs'

assert.equal(process.platform, 'win32')
const dir = process.env.RUNNER_TEMP
const root = path.join(dir, 'Test Vault & Notes')
const name = "O'Brien 100% #雪 $(test).md"
const note = path.join(root, name)
const handlers = new Map()
await activate({
  settings: { get: () => ({ vaultPath: root }) },
  panels: { handle: (key, fn) => handlers.set(key, fn) }
})
const open = handlers.get('vault.openInObsidian')
if (process.argv[2] === 'missing') {
  await mkdir(root)
  await writeFile(note, 'Test')
  const fallback = await open({path: name})
  assert.equal(fallback.opened, false)
  assert.equal(fallback.path, note)
} else {
  const receipt = path.join(dir, 'obsidian-uri.log')
  let count = 0
  for (const [input, target] of [[{}, root], [{path: name}, note]]) {
    assert.equal((await open(input)).opened, target)
    count++
    for (let i = 0; i < 60; i++) {
      const lines = await readFile(receipt, 'utf8').catch(() => '')
      if (lines.trim().split('\n').filter(Boolean).length >= count) break
      await delay(100)
    }
    const rows = (await readFile(receipt, 'utf8')).trim().split('\n')
    assert.equal(rows.length, count)
    // ShellExecute may normalize the empty URL path to a single slash.
    const uri = new URL(rows.at(-1))
    assert.equal(uri.protocol, 'obsidian:')
    assert.equal(uri.host, 'open')
    assert.equal(uri.username + uri.password + uri.hash, '')
    assert.ok(uri.pathname === '' || uri.pathname === '/')
    assert.deepEqual([...uri.searchParams], [['path', target]])
  }
  assert.equal(await readFile(note, 'utf8'), 'Test')
}
