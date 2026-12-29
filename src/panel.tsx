import {
  atom,
  Button,
  Callout,
  Checkbox,
  CodeView,
  EmptyState,
  IconButton,
  Input,
  List,
  ListItem,
  plugin,
  read,
  Row,
  Select,
  set,
  Spinner,
  Stack,
  Collapsible,
  Text,
  Textarea,
  type PanelContext
} from 'orca'

type VaultTask = {
  path: string
  revision: string
  line: number
  done: boolean
  text: string
  due: string | null
  time: string | null
  repeat: string | null
  overdue?: boolean
  due_today?: boolean
}

type NoteSummary = {
  path: string
  title: string
  tags: string[]
  updated_at?: number
  snippets?: string[]
}

type OverviewPayload = {
  vault: string
  scope?: string
  home_note_path: string
  reminders_note_path: string
  home_exists: boolean
  reminders_exist: boolean
  vault_name?: string
  exists: boolean
  total_notes: number
  inbox_count: number
  due_tasks: VaultTask[]
  upcoming_tasks: VaultTask[]
  recent_notes: NoteSummary[]
  today_date?: string
  today_note_path?: string
  today_note_exists?: boolean
}

type GardenPayload = {
  total_notes: number
  inbox_count: number
  inbox_notes: string[]
  orphan_count: number
  orphans: string[]
  broken_link_count: number
  broken_links: { source: string; target: string }[]
  due_or_overdue_count: number
  suggested_links: { source: string; mention: string; target: string }[]
}

type OpenResult = {
  opened: string | false
  path: string
  preview?: string
  truncated?: boolean
}

const preview = atom<OpenResult | null>(null)
const capturing = atom(false)
const expanded = atom(false)
const inbox = atom<NoteSummary[] | null>(null)
const taskLimit = atom(20)
const loading = atom(true)
const busy = atom(false)
const overview = atom<OverviewPayload | null>(null)
const allTasks = atom<VaultTask[]>([])
const taskFilter = atom('all')
const garden = atom<GardenPayload | null>(null)
const captureKind = atom('inbox')
const captureText = atom('')
const captureDue = atom('')
const captureTime = atom('')
const searchQuery = atom('')
const searchResults = atom<NoteSummary[] | null>(null)
const notice = atom<{ tone: 'success' | 'warning' | 'danger' | 'neutral'; text: string } | null>(null)

const CAPTURE_OPTIONS = [
  { value: 'inbox', label: 'Inbox note' },
  { value: 'daily', label: 'Today daily note' },
  { value: 'reminder', label: 'Reminder task' }
]

const TASK_FILTER_OPTIONS = [
  { value: 'all', label: 'All open' },
  { value: 'today', label: 'Today' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'due_or_overdue', label: 'Due & overdue' },
  { value: 'upcoming', label: 'Next 7 days' },
  { value: 'done', label: 'Completed' }
]

function request(name: string, payload: Record<string, string | number> = {}) {
  return plugin.request(name, { ...payload, scope: read(overview)?.scope || '' })
}

function fail(error: unknown) {
  set(notice, { tone: 'danger', text: error instanceof Error ? error.message : String(error) })
}

async function perform(action: () => Promise<void>) {
  if (read(busy)) return
  set(busy, true)
  set(notice, null)
  try {
    await action()
  } catch (error) {
    fail(error)
  } finally {
    set(busy, false)
  }
}

async function loadTasks(filter: string) {
  const res = await request('vault.tasks', filter === 'done' ? {status: 'done', due: 'all'} : {status: 'open', due: filter}) as {tasks: VaultTask[]}
  set(taskFilter, filter)
  set(taskLimit, 20)
  set(allTasks, res.tasks)
}

let revision = 0
async function search(query: string, immediate = false) {
  const id = ++revision
  set(searchQuery, query)
  set(searchResults, null)
  if (!query.trim()) return
  try {
    if (!immediate) await new Promise(resolve => setTimeout(resolve, 250))
    if (id !== revision) return
    const response = await request('vault.search', {query: query.trim()}) as {results: NoteSummary[]}
    if (id === revision) set(searchResults, response.results)
  } catch (error) {
    if (id === revision) {
      set(searchResults, [])
      fail(error)
    }
  }
}

async function scan() {
  set(garden, await request('vault.garden', {}) as GardenPayload)
}

async function refresh() {
  set(loading, true)
  try {
    const data = await plugin.request('vault.overview', {}) as OverviewPayload
    if (read(overview)?.scope !== data.scope) {
      set(preview, null)
      set(inbox, null)
      set(garden, null)
      set(expanded, false)
      set(capturing, false)
      void search('')
    }
    set(overview, data)
    if (!data.exists) return
    if (read(expanded)) await loadTasks(read(taskFilter))
    if (read(garden)) await scan()
    if (read(inbox)) await loadInbox()
    if (read(searchQuery)) void search(read(searchQuery), true)
  } finally {
    set(loading, false)
  }
}

async function loadInbox() {
  const res = await request('vault.inbox', {}) as {results: NoteSummary[]}
  set(inbox, res.results)
}

async function save() {
  const kind = read(captureKind)
  const text = read(captureText).trim()
  if (!text) return
  await request('vault.capture', {
    text, kind, due: read(captureDue).trim(), time: read(captureTime).trim()
  })
  set(captureText, '')
  set(captureDue, '')
  set(captureTime, '')
  set(capturing, false)
  const message = {tone: 'success' as const, text: kind === 'reminder' ? 'Task saved without an alert' : 'Saved'}
  set(notice, message)
  setTimeout(() => { if (read(notice) === message) set(notice, null) }, 3000)
  await refresh()
}

async function openNote(path: string) {
  const result = await request('vault.openInOrca', { path }) as OpenResult
  set(preview, result.opened ? null : result)
}

async function openObsidian(path?: string) {
  const result = await request('vault.openInObsidian', path ? { path } : {}) as OpenResult
  if (!result.opened) set(notice, { tone: 'warning', text: 'Open manually in Obsidian · ' + result.path })
}

function notes(items: NoteSummary[]) {
  return <List label="Notes">{items.map(note =>
    <ListItem key={note.path} title={(note.title || note.path).slice(0, 160)} description={note.snippets?.[0] || note.path} icon="file-text"
      onPress={() => void perform(() => openNote(note.path))} />
  )}</List>
}

export function setup(_ctx: PanelContext) {
  void perform(refresh)
}

export default function Panel() {
  const data = read(overview)
  const disabled = read(busy)
  const msg = read(notice)
  const query = read(searchQuery).trim()
  const results = read(searchResults)
  const report = read(garden)
  const full = read(expanded)
  const due = data?.due_tasks || []
  const tasks = full ? read(allTasks) : due
  const limit = full ? read(taskLimit) : 3
  const folder = read(inbox)
  const editor = read(capturing)
  const note = read(preview)
  return <Stack gap="sm">
    <Row align="center" justify="between" gap="xs">
      <Text weight="semibold" truncate>{data?.vault_name || 'Vault'}</Text>
      <Row gap="xs">
        <IconButton icon="open-external" label="Open in Obsidian" tooltip="Open in Obsidian" size="sm" variant="ghost"
          disabled={!data?.exists || disabled} onPress={() => void perform(() => openObsidian())} />
        <IconButton icon="refresh" label="Refresh" tooltip="Refresh" size="sm" variant="ghost"
          disabled={disabled} onPress={() => void perform(refresh)} />
        <IconButton icon="add" label="Quick capture" tooltip="Quick capture" size="sm" variant="ghost"
          disabled={!data?.exists || disabled} onPress={() => set(capturing, !editor)} />
      </Row>
    </Row>
    {msg?.tone === 'danger' ? <Callout tone="danger" title="Vault"><Text size="xs">{msg.text}</Text>
      <Button size="sm" variant="ghost" onPress={() => void perform(refresh)}>Refresh</Button>
    </Callout> : msg ? <Text size="xs" tone={msg.tone}>{msg.text}</Text> : null}
    {!data ? (read(loading) ? <Spinner label="Loading vault" /> : null) : !data.vault ?
      <EmptyState title="Choose a vault" description="Set the vault folder in Settings → Plugins → Obsidian Vault, then refresh." /> :
      !data.exists ?
      <EmptyState title="Vault not initialized" description={data.vault}>
        <Button disabled={disabled} onPress={() => void perform(async () => {
          await request('vault.init', {})
          await refresh()
        })}>Initialize vault</Button>
      </EmptyState> :
    <Stack gap="sm">
      {note ? <Stack gap="xs">
        <Row align="center" justify="between" wrap>
          <Text weight="semibold" truncate>{note.path}</Text>
          <Button size="sm" variant="ghost" onPress={() => set(preview, null)}>Close preview</Button>
        </Row>
        <Text size="xs" muted>Add the vault as an Orca folder project to open editor tabs.</Text>
        <CodeView label="Note preview" code={note.preview || 'Empty note'} wrap />
        {note.truncated ? <Text muted size="xs">Preview limited to 16,000 characters.</Text> : null}
        <Button size="sm" disabled={disabled} onPress={() => void perform(() => openObsidian(note.path))}>Open note in Obsidian</Button>
      </Stack> : null}
      {editor ? <Stack gap="xs">
        <Textarea label="Quick capture" placeholder="Write a note or task…" rows={3} disabled={disabled}
          value={read(captureText)} onChange={v => set(captureText, v)} />
        <Select label="Destination" labelHidden options={CAPTURE_OPTIONS} disabled={disabled}
          value={read(captureKind)} onChange={v => set(captureKind, v)} />
        {read(captureKind) === 'reminder' ? <Stack gap="xs">
          <Input label="Due date" placeholder="YYYY-MM-DD" disabled={disabled} value={read(captureDue)} onChange={v => set(captureDue, v)} />
          <Input label="Time" placeholder="HH:MM" disabled={disabled} value={read(captureTime)} onChange={v => set(captureTime, v)} />
          <Text muted size="xs">Saves a Markdown task. No scheduled alert.</Text>
        </Stack> : null}
        <Row gap="xs">
          <Button size="sm" tone="accent" variant="solid" disabled={disabled || !read(captureText).trim()} onPress={() => void perform(save)}>Save</Button>
          <Button size="sm" variant="ghost" onPress={() => set(capturing, false)}>Hide</Button>
        </Row>
      </Stack> : null}
      <Input label="Search notes" labelHidden type="search" placeholder="Search notes…" value={read(searchQuery)}
        onChange={v => void search(v)} onSubmit={v => void search(v, true)} />
      {query ? <Stack gap="xs">
        <Button variant="ghost" size="sm" onPress={() => void search('')}>Back to today</Button>
        {results === null ? <Spinner label="Searching" /> : results.length ? notes(results) : <Text muted>No matches</Text>}
      </Stack> : <Stack gap="sm">
        <Button icon="calendar" size="sm" variant="outline" disabled={disabled} onPress={() => void perform(async () => {
          const daily = await request('vault.daily', {}) as {path: string}
          await refresh()
          await openNote(daily.path)
        })}>{data.today_note_exists ? 'Today' : 'Create today'} · {data.today_date}</Button>
        <Stack gap="xs">
          <Row align="center" justify="between" wrap>
            <Text tone={tasks.some(task => task.overdue) ? 'warning' : 'neutral'} size="xs" weight="semibold">{full ? 'TASKS' : 'DUE'} · {tasks.length}</Text>
            <Button variant="ghost" size="sm" disabled={disabled} onPress={() => void perform(async () => {
              if (!full) await loadTasks('all')
              set(expanded, !full)
            })}>{full ? 'Show less' : 'All reminders'}</Button>
          </Row>
          {full ? <Select label="Filter tasks" labelHidden disabled={disabled} options={TASK_FILTER_OPTIONS}
            value={read(taskFilter)} onChange={v => void perform(() => loadTasks(v))} /> : null}
          {!tasks.length ? <Text muted size="xs">{full ? 'No matching tasks' : 'Nothing due today'}</Text> : null}
          {tasks.slice(0, limit).map(task =>
            <Checkbox key={task.path + ':' + task.line} label={task.text.replace(/📅\s*\d{4}-\d{2}-\d{2}|⏰\s*\d{2}:\d{2}/g, '').trim().slice(0, 100) || 'Task'}
              description={[task.overdue ? 'Overdue' : '', task.due_today ? 'Today' : task.due, task.time].filter(Boolean).join(' · ')}
              checked={task.done} disabled={disabled} onChange={() => void perform(async () => {
                await request('vault.toggleTask', {path: task.path, line: task.line, revision: task.revision || ''})
                await refresh()
              })} />
          )}
          {full && tasks.length > limit ? <Button size="sm" variant="ghost" onPress={() => set(taskLimit, limit + 20)}>Show more</Button> : null}
        </Stack>
        <Stack gap="xs">
          <Text muted size="xs" weight="semibold">RECENT NOTES</Text>
          {data.recent_notes.length ? notes(data.recent_notes.slice(0, 5)) : <Text size="xs" muted>No notes yet</Text>}
        </Stack>
        <Collapsible title="Vault health" onChange={open => {
          if (open) void perform(scan)
          else set(garden, null)
        }}>
          {report ? <Stack gap="xs">
            <Text size="xs">{report.total_notes} notes · {report.orphan_count} orphans · {report.broken_link_count} broken links</Text>
            {report.orphans.slice(0, 5).map(path => <Text key={path} size="xs" truncate>Orphan · {path}</Text>)}
            {report.broken_links.slice(0, 5).map((link, i) => <Text key={i} size="xs">{link.source} → {link.target}</Text>)}
            {report.suggested_links.slice(0, 5).map((link, i) => <Text key={i} size="xs">Suggested · {link.source} → {link.target}</Text>)}
          </Stack> : null}
          <Button variant="ghost" size="sm" disabled={disabled} onPress={() => void perform(scan)}>Scan</Button>
        </Collapsible>
        <Collapsible title="More actions">
          <Stack gap="xs">
            {data.home_exists ? <Button variant="ghost" size="sm" onPress={() => void perform(() => openNote(data.home_note_path))}>Home</Button> : null}
            {data.reminders_exist ? <Button variant="ghost" size="sm" onPress={() => void perform(() => openNote(data.reminders_note_path))}>Reminders</Button> : null}
            <Button variant="ghost" size="sm" onPress={() => folder ? set(inbox, null) : void perform(loadInbox)}>Inbox · {data.inbox_count}</Button>
            {folder ? folder.length ? notes(folder) : <Text muted size="xs">Inbox empty</Text> : null}
            <Text muted size="xs" truncate>{data.vault}</Text>
          </Stack>
        </Collapsible>
      </Stack>}
    </Stack>}
  </Stack>
}
