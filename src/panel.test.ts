import { afterEach, assert, mount, mockHost, test, type TestPanel } from 'orca/testing'
import * as panel from './panel'

let view: TestPanel | undefined
afterEach(() => view?.unmount())

const tasks = Array.from({length: 5}, (_, i) => ({path: 'Reminders.md', line: i + 1, text: 'Task ' + i, done: false}))
const data = {exists: true, vault: '/vault', due_tasks: tasks, recent_notes: [], inbox_count: 0}

test('compact due list, full list and draft recovery', async () => {
  const host = mockHost({requests: {
    'vault.overview': data,
    'vault.tasks': {tasks},
    'vault.capture': () => { throw new Error('Save failed') }
  }})
  view = await mount(panel, {host})
  assert.equal(view.findAll({role: 'checkbox'}).length, 3)
  await view.press({text: 'All reminders'})
  assert.equal(view.findAll({role: 'checkbox'}).length, 5)
  await view.press({label: 'Quick capture'})
  await view.type({role: 'textbox', label: 'Quick capture'}, 'draft')
  await view.press({text: 'Save'})
  assert.ok(view.find({text: 'Save failed'}))
  await view.press({text: 'Hide'})
  await view.press({label: 'Refresh'})
  await view.press({label: 'Quick capture'})
  assert.equal(view.valueOf({role: 'textbox', label: 'Quick capture'}), 'draft')
  assert.deepEqual(view.errors, [])
})

test('search submit and return to dashboard', async () => {
  view = await mount(panel, {host: mockHost({requests: {
    'vault.overview': data,
    'vault.search': {results: [{title: 'Match', path: 'match.md'}]}
  }})})
  await view.type({label: 'Search notes'}, 'Match', {submit: true})
  assert.ok(JSON.stringify(view.tree()).includes('match.md') || view.summary().join().includes('1 item'))
  await view.press({text: 'Back to today'})
  assert.equal(view.valueOf({label: 'Search notes'}), '')
  assert.deepEqual(view.errors, [])
})

for (const theme of ['light', 'dark'] as const) {
  test(theme + ' reminder editor, task toggle and health report', async () => {
    let completed = false
    view = await mount(panel, {theme, host: mockHost({requests: {
      'vault.overview': data,
      'vault.toggleTask': () => { completed = true; return {done: true} },
      'vault.garden': {total_notes: 2, orphan_count: 0, broken_link_count: 0,
        orphans: [], broken_links: [], suggested_links: []}
    }})})
    await view.toggle({label: 'Task 0'})
    assert.ok(completed)
    await view.press({label: 'Quick capture'})
    await view.select({label: 'Destination'}, 'reminder')
    assert.ok(view.find({label: 'Due date'}))
    await view.press({text: 'Hide'})
    await view.toggle({label: 'Vault health'})
    assert.ok(view.find({text: /2 notes/}))
    assert.deepEqual(view.errors, [])
    assert.deepEqual(view.warnings, [])
  })
}

test('no folder setup or initialization on first open', async () => {
  view = await mount(panel, {host: mockHost({requests: {
    'vault.overview': {exists: false, vault: ''}
  }})})
  assert.ok(JSON.stringify(view.tree()).includes('Choose a vault'))
  assert.equal(view.find({text: 'Initialize vault'}), null)
  assert.deepEqual(view.errors, [])
})

test('custom note path opens an offline preview and handles missing desktop app', async () => {
  view = await mount(panel, {host: mockHost({requests: {
    'vault.overview': {...data, home_exists: true, home_note_path: 'Start.md'},
    'vault.openInOrca': {opened: false, path: 'Start.md', preview: 'Local preview'},
    'vault.openInObsidian': {opened: false, path: '/vault/Start.md'}
  }})})
  await view.toggle({label: 'More actions'})
  await view.press({text: 'Home'})
  assert.ok(JSON.stringify(view.tree()).includes('Local preview'))
  await view.press({text: 'Open note in Obsidian'})
  assert.ok(view.find({text: /Open manually/}))
  await view.press({text: 'Close preview'})
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
})

test('capture passes date and time to the selected vault and clears the saved draft', async () => {
  let saved: unknown
  view = await mount(panel, {host: mockHost({requests: {
    'vault.overview': {...data, scope: 'current'},
    'vault.capture': (input: unknown) => { saved = input; return {path: 'Tasks.md'} }
  }})})
  await view.press({label: 'Quick capture'})
  await view.select({label: 'Destination'}, 'reminder')
  await view.type({role: 'textbox', label: 'Quick capture'}, 'Read')
  await view.type({label: 'Due date'}, '2028-02-29')
  await view.type({label: 'Time'}, '15:00')
  await view.press({text: 'Save'})
  assert.deepEqual(saved, {scope: 'current', kind: 'reminder', text: 'Read', due: '2028-02-29', time: '15:00'})
  await view.press({label: 'Quick capture'})
  assert.equal(view.valueOf({role: 'textbox', label: 'Quick capture'}), '')
  assert.deepEqual(view.errors, [])
})
