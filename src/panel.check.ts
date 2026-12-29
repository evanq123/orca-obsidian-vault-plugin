import { defineCheck, hostError } from 'orca/testing'

const empty = {vault: '/vault', exists: true, due_tasks: [], recent_notes: [], inbox_count: 0}
const long = 'A very long entry '.repeat(12)
export default defineCheck({
  unconfigured: {settings: {vaultPath: ''}},
  missing: {requests: {'vault.overview': {exists: false, vault: '/missing'}}},
  empty: {requests: {'vault.overview': empty}},
  unavailable: {requests: {'vault.overview': hostError('unavailable', 'Check the vault folder')}},
  crowded: {requests: {'vault.overview': {
    ...empty, vault_name: long, today_date: '2026-01-01', today_note_exists: true,
    due_tasks: Array.from({length: 30}, (_, i) => ({
      text: long, path: 'Reminders.md', line: i + 1, overdue: true, done: false
    })),
    recent_notes: [{title: long, path: 'long.md'}]
  }}}
})
