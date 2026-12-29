import assert from 'node:assert/strict'
import { appendFileSync } from 'node:fs'
import { chmod, link, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import activate from '../worker/main.mjs'
import { edit } from '../worker/files.mjs'
import { run, layout } from '../worker/vault.mjs'

async function worker(settings, host = {has: () => false}) {
  const handlers = new Map()
  await activate({
    settings: {get: name => name ? settings[name] : settings},
    panels: {handle: (name, handler) => handlers.set(name, handler)},
    host
  })
  return (name, input) => handlers.get('vault.' + name)(input)
}

async function fixture(t, options = {}, host) {
  const dir = await mkdtemp(path.join(await realpath(tmpdir()), 'orca-vault-'))
  t.after(() => rm(dir, {recursive: true, force: true}))
  const vaultPath = path.join(dir, 'Test Vault')
  const settings = {vaultPath, ...options}
  const request = await worker(settings, host)
  const file = rel => path.join(vaultPath, rel)
  const read = rel => readFile(file(rel), 'utf8')
  return {dir, vaultPath, settings, request, file, read}
}

test('setup requires a chosen folder and initialization is explicit and non-destructive', async t => {
  const blank = await worker({})
  assert.equal((await blank('overview')).vault, '')
  await assert.rejects(blank('init'), /settings/)
  const {dir, request, vaultPath, file, read} = await fixture(t)
  assert.equal((await request('overview')).exists, false)
  await assert.rejects(request('capture', {text: 'Not yet'}), /missing/)
  assert.deepEqual(await readdir(dir), [])
  await request('init')
  assert.deepEqual(await readdir(vaultPath), [])
  await writeFile(file('Home.md'), '# Original')
  await request('init')
  assert.deepEqual(await readdir(vaultPath), ['Home.md'])
  assert.equal(await read('Home.md'), '# Original')
})

test('standalone worker round trip, template reuse and stale tasks', async t => {
  const {request, file, read} = await fixture(t, {obsidianVaultCommand: '/missing/ignored'})
  await request('init')
  const note = await request('capture', {text: 'Test inbox'})
  assert.equal((await request('inbox')).results[0].path, note.path)
  assert.equal((await request('search', {query: 'Test inbox'})).results[0].path, note.path)
  await mkdir(file('90-Templates'))
  await writeFile(file('90-Templates/Daily Note.md'), '# {{title}}\n{{date}}\n- [ ] Review')
  const daily = await request('daily', {append: 'Daily entry'})
  const initial = await request('overview')
  assert.equal(initial.today_note_path, daily.path)
  assert.ok((await read(daily.path)).startsWith('# ' + initial.today_date + '\n' + initial.today_date))
  assert.equal((await request('tasks')).tasks.length, 1)
  assert.equal((await request('daily')).created, false)
  const due = initial.today_date
  await request('capture', {kind: 'reminder', text: 'Test task', due, time: '14:30', repeat: 'weekly'})
  const [task] = (await request('tasks', {due: 'due_or_overdue'})).tasks
  assert.equal(task.time, '14:30')
  assert.equal(task.repeat, 'weekly')
  assert.equal((await request('toggleTask', task)).done, true)
  assert.equal((await request('overview')).due_tasks.length, 0)
  await assert.rejects(request('toggleTask', task), /changed/)
  const [done] = (await request('tasks', {status: 'done'})).tasks
  assert.ok(done.text.endsWith('✅ ' + due))
  assert.equal((await request('toggleTask', done)).done, false)
  assert.equal((await request('garden')).inbox_count, 1)
})

test('arbitrary layout, nested settings, blank folders and stale settings', async t => {
  const {request, file, vaultPath, settings, read} = await fixture(t, {
    inboxFolder: 'In/Queue', dailyFolder: '', remindersNote: 'Work/Todos.md', homeNote: 'Start.md',
    templatesFolder: '', dailyTemplate: ''
  })
  await mkdir(vaultPath)
  await writeFile(file('Start.md'), '# Start')
  const {scope, home_exists} = await request('overview')
  assert.equal(home_exists, true)
  assert.deepEqual(await readdir(vaultPath), ['Start.md'])
  assert.match((await request('capture', {text: 'Note'})).path, /^In\/Queue\//)
  assert.equal((await request('capture', {kind: 'reminder', text: 'Read'})).path, 'Work/Todos.md')
  const daily = await request('daily', {date: '2028-02-29', append: 'Leap'})
  assert.equal(daily.path, '2028-02-29.md')
  assert.match(await read(daily.path), /Leap/)
  assert.equal((await request('overview')).inbox_count, 1)
  settings.inboxFolder = ''
  await assert.rejects(request('capture', {scope, text: 'Wrong place'}), /settings changed/)
  assert.equal((await request('inbox')).results.length, 2)
})

test('calendar boundaries, task formats, frontmatter, fences, tags, filters and CRLF', async t => {
  const {request, vaultPath, file, read} = await fixture(t)
  const day = new Date(2028, 1, 29, 23, 55)
  const tasks = (due, status) => run(vaultPath, vaultPath, layout({}), 'tasks', {due, status}, day).tasks
  await mkdir(vaultPath)
  const original = [
    '\uFEFF---', 'key: {{unexpanded}}', '- [ ] YAML', '---',
    '~~~', '- [ ] Fenced', '~~~', '\x60\x60\x60md', '- [ ] Code', '\x60\x60\x60',
    '\t* [ ]  Yesterday due:: 2028-02-28 at: 08:05 #ops  ',
    '- [X] Past 📅 2028-02-27', '- [ ] Today 🔁 every week 📅 2028-02-29',
    '- [ ] Next 📅 2028-03-07', '- [ ] Later 📅 2028-03-08',
    '- [ ] Invalid 📅 2028-02-31 ⏰ 28:01', '- [ ] Undated'
  ].join('\r\n')
  await writeFile(file('Tasks.md'), original, {mode: 0o640})
  await chmod(file('Tasks.md'), 0o640) // Keep the fixture independent of the parent's umask.
  assert.equal(tasks('all', 'all').length, 7)
  assert.equal(tasks('overdue').length, 1)
  assert.equal(tasks('today')[0].repeat, 'every week')
  assert.equal(tasks('upcoming').length, 2)
  assert.equal(tasks('all').find(t => t.text.startsWith('Invalid')).due, null)
  const [task] = tasks('due_or_overdue')
  assert.equal(task.line, 11)
  assert.deepEqual(task.tags, ['ops'])
  assert.equal(task.time, '08:05')
  await request('toggleTask', task)
  if (process.platform !== 'win32') assert.equal((await stat(file('Tasks.md'))).mode & 0o777, 0o640)
  const completed = (await request('tasks', {status: 'done'})).tasks.find(t => t.line === task.line)
  await request('toggleTask', completed)
  assert.equal(await read('Tasks.md'), original)
  await assert.rejects(request('tasks', {due: 'invalid'}), /filter/)
  await assert.rejects(request('tasks', {status: 'invalid'}), /status/)
})

test('invalid captures and dates leave the vault unchanged', async t => {
  const {request, vaultPath} = await fixture(t)
  await request('init')
  for (const input of [{due: '2026-02-29'}, {time: '24:00'}, {time: '11:60'}, {text: 'a\nb'}, {text: ' '}]) {
    await assert.rejects(request('capture', {kind: 'reminder', text: 'test', ...input}))
  }
  await assert.rejects(request('daily', {date: '2026-13-01'}))
  await assert.rejects(request('daily', {append: '\0'}))
  await assert.rejects(request('toggleTask', {path: 'Missing/A.md', line: 1, revision: 'stale'}))
  assert.deepEqual(await readdir(vaultPath), [])
})

test('garden and search parse titles, snippets, tags, aliases and links outside code', async t => {
  const {request, vaultPath, file} = await fixture(t)
  await mkdir(vaultPath)
  await mkdir(file('Folder'))
  await writeFile(file('Folder/Beta.md'), '# Beta\npartial')
  await writeFile(file('Delta.md'), 'Example')
  await writeFile(file('Alpha.md'), [
    '---', 'title: "Architecture"', 'tags:', '  - project', '---',
    'partial unique #team/dev [[Folder/Beta#heading|B]] [[Missing]] Delta',
    '~~~', '[[Ignored]] #ignore', '~~~'
  ].join('\n'))
  const {results} = await request('search', {query: 'partial UNIQUE'})
  assert.equal(results.length, 1)
  assert.equal(results[0].title, 'Architecture')
  assert.deepEqual(results[0].tags, ['project', 'team/dev'])
  assert.match(results[0].snippets[0], /^L6:/)
  const health = await request('garden')
  assert.deepEqual(health.broken_links, [{source: 'Alpha.md', target: 'Missing'}])
  assert.ok(health.orphans.includes('Alpha.md'))
  assert.ok(!health.orphans.includes('Folder/Beta.md'))
  assert.deepEqual(health.suggested_links, [{source: 'Alpha.md', mention: 'Delta', target: 'Delta.md'}])
})

test('parallel captures, daily and reminder appends retain every entry even if notifications fail', async t => {
  const {request, read, vaultPath} = await fixture(t, {}, {
    has: () => true, call: async () => { throw new Error('unavailable') }
  })
  await request('init')
  for (const kind of ['daily', 'reminder', 'inbox']) {
    const writes = Array.from({length: 16}, (_, i) => request('capture', {kind, text: kind === 'inbox' ? 'Same' : 'Entry-' + i}))
    const saved = await Promise.all(writes)
    if (kind === 'inbox') assert.equal(new Set(saved.map(s => s.path)).size, 16)
    else assert.equal(new Set((await read(saved[0].path)).match(/Entry-\d+/g)).size, 16)
  }
  assert.equal((await readdir(vaultPath, {recursive: true})).filter(p => p.includes('.orca-')).length, 0)
})

test('concurrent editors and lock conflicts preserve the winning note', async t => {
  const {file, read, request, vaultPath} = await fixture(t)
  await request('init')
  await writeFile(file('A.md'), '- [ ] old')
  const [task] = (await request('tasks')).tasks
  await writeFile(file('A.md'), '- [ ] new')
  await assert.rejects(request('toggleTask', task), /changed/)
  assert.throws(() => edit(vaultPath, 'A.md', () => {
    assert.throws(() => edit(vaultPath, 'A.md', () => ({text: 'stale'})), /busy/)
    appendFileSync(file('A.md'), ' external')
    return {text: 'lost'}
  }), /changed/)
  assert.equal(await read('A.md'), '- [ ] new external')
  assert.deepEqual(await readdir(vaultPath), ['A.md'])
})

test('reject escapes, links, invalid UTF-8 and non-Markdown notes, including configured destinations', async t => {
  const {request, settings, dir, file, vaultPath} = await fixture(t)
  await request('init')
  const outside = path.join(dir, 'outside.md')
  await writeFile(outside, '- [ ] private')
  await symlink(dir, file('escape'), 'junction')
  if (process.platform === 'win32') await link(outside, file('link.md'))
  else await symlink(outside, file('link.md'))
  await link(outside, file('hard.md'))
  await writeFile(file('.hidden.md'), 'hidden')
  await writeFile(file('binary.md'), Buffer.from([255]))
  assert.equal((await request('overview')).total_notes, 0)
  for (const rel of [outside, 'C:/bad.md', '../outside.md', 'escape/outside.md', 'x\\..\\outside.md',
    '.hidden.md', 'link.md', 'hard.md', 'binary.md', 'other.txt']) {
    for (const name of ['openInOrca', 'openInObsidian', 'toggleTask']) {
      await assert.rejects(request(name, {path: rel, line: 1, revision: 'stale'}))
    }
    settings.remindersNote = rel
    await assert.rejects(request('capture', {kind: 'reminder', text: 'No'}))
    delete settings.remindersNote
  }
  settings.dailyFolder = 'escape'
  await assert.rejects(request('daily'))
  settings.dailyFolder = 'Journal'
  settings.dailyTemplate = 'link.md'
  await assert.rejects(request('daily'))
  settings.dailyTemplate = ''
  settings.inboxFolder = '../outside'
  await assert.rejects(request('capture', {text: 'no'}))
  settings.inboxFolder = ''
  settings.vaultPath = file('escape')
  await assert.rejects(request('init'))
  assert.equal(await readFile(outside, 'utf8'), '- [ ] private')
  assert.ok((await readdir(vaultPath)).includes('link.md'))
})

test('opening uses a matching local workspace or returns a plain bounded preview', async t => {
  const {request, file, settings, vaultPath} = await fixture(t)
  await request('init')
  await writeFile(file('Home.md'), 'A'.repeat(20000))
  const preview = await request('openInOrca')
  assert.equal(preview.preview.length, 16000)
  assert.ok(preview.truncated)
  const calls = []
  const native = await worker(settings, {has: () => true, call: async (name, args) => {
    calls.push([name, args])
    if (name === 'workspace.list') return {workspaces: [
      {id: 'remote', path: vaultPath, hostId: 'ssh:remote'}, {id: 'local', path: vaultPath, hostId: 'local'}
    ]}
    return {opened: true}
  }})
  assert.equal((await native('openInOrca')).opened, file('Home.md'))
  assert.deepEqual(calls.at(-1), ['editor.open', {workspaceId: 'local', path: 'Home.md'}])
})

test('Windows URI opens use a fixed launcher and pass the path only as data', async () => {
  const { uriLaunch } = await import('../worker/main.mjs')
  const note = "C:\\Notes & 100%\\O'Brien 雪 #1 $(test).md"
  const plan = uriLaunch(note, 'win32', { SYSTEMROOT: 'C:\\Windows' })
  assert.equal(plan.opener, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  assert.equal(plan.options.shell, false)
  assert.equal(plan.options.windowsHide, true)
  assert.equal(plan.options.env.ORCA_OBSIDIAN_URI, plan.uri)
  assert.equal(new URL(plan.uri).searchParams.get('path'), note)
  assert.deepEqual(plan.args, uriLaunch('D:\\Other', 'win32', { WINDIR: 'C:\\Windows' }).args)
  assert.equal(uriLaunch(note, 'win32', {}).opener, undefined)
  for (const platform of ['linux', 'darwin']) {
    const native = uriLaunch('/tmp/A & B.md', platform, {})
    assert.deepEqual(native.args, ['obsidian://open?path=%2Ftmp%2FA%20%26%20B.md'])
    assert.equal(native.options.shell, false)
  }
})
