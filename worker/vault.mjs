import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { edit, readNote, relative, scan } from './files.mjs'
import { dateString, timeString, validDate, validTime, parse, toggle, filterTasks, searchHit, garden } from './markdown.mjs'

export function layout(settings) {
  const folder = (key, fallback) => relative((settings[key] ?? fallback).trim(), true)
  return {
    inboxFolder: folder('inboxFolder', '00-Inbox'),
    dailyFolder: folder('dailyFolder', '01-Daily'),
    templatesFolder: folder('templatesFolder', '90-Templates'),
    homeNote: relative((settings.homeNote ?? 'Home.md').trim()),
    remindersNote: relative((settings.remindersNote ?? 'Reminders.md').trim()),
    dailyTemplate: settings.dailyTemplate === '' ? '' : relative(settings.dailyTemplate ?? '90-Templates/Daily Note.md')
  }
}

function append(text, entry, blank = false) {
  const newline = text.match(/\r\n|\r|\n/)?.[0] || '\n'
  if (text && !text.endsWith(newline)) text += newline
  if (blank && text && !text.endsWith(newline + newline)) text += newline
  return text + entry.replace(/\r\n|\r|\n/g, newline) + newline
}

function cleanAppend(value) {
  if (value?.includes('\0')) throw new Error('Expected Markdown text.')
  return value?.trim()
}

function daily(dir, settings, now, day, appendText) {
  if (!validDate(day)) throw new Error('Enter a valid date in YYYY-MM-DD format.')
  const rel = path.posix.join(settings.dailyFolder, day + '.md')
  return edit(dir, rel, existing => {
    let text = existing
    if (text === undefined) {
      const template = settings.dailyTemplate ? readNote(dir, settings.dailyTemplate)?.text : undefined
      text = (template ?? '# {{date}}\n').replaceAll('{{date}}', day).replaceAll('{{title}}', day)
    }
    if (appendText) text = append(text, '- [' + timeString(now) + '] ' + appendText, true)
    return { text, result: { path: rel, created: existing === undefined } }
  })
}

function capture(dir, settings, now, input) {
  const value = cleanAppend(input.text)
  if (!value) throw new Error('Enter something to capture.')
  const day = dateString(now)
  if (input.kind === 'daily') return daily(dir, settings, now, day, value)
  if (input.kind === 'reminder') {
    const due = input.due?.trim() || null
    const time = input.time?.trim() || null
    const repeat = input.repeat?.trim() || null
    if (due && !validDate(due)) throw new Error('Enter a valid due date in YYYY-MM-DD format.')
    if (time && !validTime(time)) throw new Error('Enter a valid 24-hour time in HH:MM format.')
    if (/[\r\n]/.test(value) || (repeat && !/^[a-z0-9 ,_-]+$/i.test(repeat))) {
      throw new Error('Use one line per reminder and a plain repeat interval.')
    }
    const markdown = ['- [ ]', value, due && '📅 ' + due, time && '⏰ ' + time, repeat && '🔁 ' + repeat]
      .filter(Boolean).join(' ')
    const rel = settings.remindersNote
    return edit(dir, rel, existing => {
      const text = append(existing ?? '# ' + path.posix.basename(rel).slice(0, -3) + '\n\n', markdown)
      const line = text.split(/\r\n|\r|\n/).length - 1
      if (!parse(rel, text).tasks.some(task => task.line === line)) {
        throw new Error('Check the reminder note for an unclosed code block.')
      }
      return { text, result: { path: rel, line, markdown, due, time, repeat } }
    })
  }
  if (input.kind && input.kind !== 'inbox') throw new Error('Unsupported capture kind.')
  const heading = Array.from(value.split(/\r|\n/, 1)[0]).slice(0, 48).join('')
  const slug = heading.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'note'
  const stamp = day + '-' + timeString(now).replace(':', '') + String(now.getSeconds()).padStart(2, '0')
  const rel = path.posix.join(settings.inboxFolder, [stamp, slug, randomUUID().slice(0, 8)].join('-') + '.md')
  return edit(dir, rel, existing => {
    if (existing !== undefined) throw new Error('Capture already exists. Retry.')
    const text = '---\ntype: inbox\ncaptured: ' + day + 'T' + timeString(now) +
      '\ntags: [inbox]\n---\n\n# ' + heading + '\n\n' + value + '\n'
    return { text, result: { path: rel, bytes: Buffer.byteLength(text), mode: 'create' } }
  })
}

export function run(dir, root, settings, action, input, now = new Date()) {
  const today = dateString(now)
  if (action === 'init') return { vault: root }
  if (action === 'daily') return daily(dir, settings, now, input.date || today, cleanAppend(input.append))
  if (action === 'capture') return capture(dir, settings, now, input)
  if (action === 'toggleTask') {
    if (!Number.isSafeInteger(input.line) || input.line < 1 || !input.revision) throw new Error('Invalid task reference. Refresh.')
    return edit(dir, input.path, text => toggle(text, input, today), { create: false })
  }
  const dailyPath = path.posix.join(settings.dailyFolder, today + '.md')
  const query = input.query?.trim().toLowerCase()
  if (action === 'search' && !query) return { results: [] }
  const notes = []
  const tasks = []
  const inbox = []
  const matches = []
  scan(dir, ({ path: rel, text, stat }) => {
    if (settings.templatesFolder && rel.startsWith(settings.templatesFolder + '/')) return
    const { title, type, tags, tasks: found, links, body } = parse(rel, text)
    const note = { path: rel, title, tags, type, updated_at: Math.floor(stat.mtimeMs / 1000), size: stat.size }
    if (action === 'search') {
      const hit = searchHit(note, text, query)
      if (hit) matches.push(hit)
      return
    }
    if (settings.inboxFolder ? rel.startsWith(settings.inboxFolder + '/') : !rel.includes('/')) inbox.push(note)
    notes.push(action === 'garden' ? { ...note, body, links } : note)
    for (const task of found) tasks.push(task)
  })
  if (action === 'search') {
    const full = matches.filter(m => m.complete)
    const results = (full.length ? full : matches).sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    return { results: results.slice(0, 20) }
  }
  if (action === 'tasks') return { tasks: filterTasks(tasks, today, input) }
  const recent = (a, b) => b.updated_at - a.updated_at || a.path.localeCompare(b.path)
  if (action === 'inbox') return { results: inbox.sort(recent).slice(0, 50) }
  const due = filterTasks(tasks, today, { due: 'due_or_overdue' })
  const summary = { vault: root, total_notes: notes.length, inbox_count: inbox.length }
  if (action === 'garden') return {
    ...summary, ...garden(notes, settings), due_or_overdue_count: due.length, inbox_notes: inbox.map(n => n.path)
  }
  return {
    ...summary, exists: true, vault_name: path.basename(root),
    home_note_path: settings.homeNote, reminders_note_path: settings.remindersNote,
    home_exists: notes.some(n => n.path === settings.homeNote),
    reminders_exist: notes.some(n => n.path === settings.remindersNote),
    today_date: today, today_note_path: dailyPath, today_note_exists: notes.some(n => n.path === dailyPath),
    due_tasks: due, upcoming_tasks: filterTasks(tasks, today, { due: 'upcoming' }), recent_notes: notes.sort(recent).slice(0, 15)
  }
}
