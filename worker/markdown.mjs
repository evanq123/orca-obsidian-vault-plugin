import path from 'node:path/posix'
import { revision } from './files.mjs'

const pad = n => String(n).padStart(2, '0')
export const dateString = d => [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-')
export const timeString = d => pad(d.getHours()) + ':' + pad(d.getMinutes())
export const validTime = s => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s)

export function validDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || s.startsWith('0000')) return false
  const d = new Date(s + 'T00:00:00Z')
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s
}

const taskPattern = /^(\s*[-*+]\s+)\[([ xX])\](\s+)(\S.*)$/
const stem = rel => path.basename(rel).slice(0, -3)
const tagsOf = line => Array.from(line.matchAll(/(?:^|\s)#([\p{L}][\p{L}\p{N}_/-]*)/gu), m => m[1])
const unquote = s => s.trim().replace(/^(["'])(.*)\1$/, '$2')

// Only read common scalar and tag-list fields. Never rewrite YAML.
function header(lines, tags) {
  const fields = { end: 0 }
  if (lines[0].replace(/^\uFEFF/, '').trimEnd() !== '---') return fields
  const end = lines.findIndex((s, i) => i > 0 && /^---\s*$/.test(s))
  if (end < 0) return fields
  fields.end = end + 1
  let list = false
  for (const line of lines.slice(1, end)) {
    const scalar = /^(title|type):\s*(.*)/.exec(line)
    if (scalar) fields[scalar[1]] = unquote(scalar[2])
    const inline = /^tags?:\s*(.*)/.exec(line)
    const item = list && /^\s*-\s+(.+)/.exec(line)
    if (inline || item) {
      for (const raw of (inline || item)[1].replace(/^\[|\]$/g, '').split(',')) {
        const tag = unquote(raw).replace(/^#/, '')
        if (tag) tags.add(tag)
      }
    }
    list = Boolean((inline && !inline[1]) || item)
  }
  return fields
}

export function parse(rel, text) {
  const lines = text.split(/\r\n|\n|\r/)
  const tags = new Set()
  const fields = header(lines, tags)
  const tasks = []
  const links = new Set()
  const body = []
  let title = fields.title
  let fence
  let hash
  for (let i = fields.end; i < lines.length; i++) {
    const line = lines[i]
    const marker = /^\s*(\x60{3,}|~{3,})(.*)/.exec(line)
    if (fence) {
      if (marker && marker[1].startsWith(fence) && !marker[2].trim()) fence = null
      continue
    }
    if (marker) { fence = marker[1]; continue }
    if (!title && line.startsWith('# ')) title = line.slice(2).trim()
    const plain = line.replace(/\x60[^\x60]*\x60/g, '')
    for (const tag of tagsOf(plain)) tags.add(tag)
    for (const match of plain.matchAll(/\[\[([^\[\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g)) {
      if (match[1].trim()) links.add(match[1].trim())
    }
    body.push(plain)
    const task = taskPattern.exec(line)
    if (!task) continue
    const value = task[4].trim()
    const due = /(?:📅|\bdue::?)\s*(\d{4}-\d\d-\d\d)\b/i.exec(value)?.[1]
    const time = /(?:⏰|\bat::?)\s*(\d\d:\d\d)\b/i.exec(value)?.[1]
    const repeat = /(?:🔁|\brepeat::?)\s*([a-z0-9 ,_-]+?)(?= (?:due:|at:)|[^a-z0-9 ,_-]|$)/i.exec(value)?.[1]
    hash ??= revision(text)
    tasks.push({
      path: rel, line: i + 1, done: task[2] !== ' ', text: value, revision: hash,
      due: validDate(due) ? due : null, time: validTime(time) ? time : null,
      repeat: repeat?.trim() || null, tags: tagsOf(value)
    })
  }
  return {
    title: title || stem(rel), type: fields.type || null, tags: [...tags],
    tasks, links: [...links], body: body.join('\n')
  }
}

export function toggle(text, { path, line, revision: expected }, today) {
  const task = parse(path, text).tasks.find(t => t.line === line)
  if (!task || !expected || expected !== task.revision) throw new Error('Task changed. Refresh before retrying.')
  const lines = text.split(/(\r\n|\n|\r)/)
  const index = (line - 1) * 2
  const [, prefix, , space, body] = taskPattern.exec(lines[index])
  const value = task.done ? body.replace(/[ \t]*✅\s*\d{4}-\d\d-\d\d\b/g, '')
    : /✅\s*\d{4}-\d\d-\d\d\b/.test(body) ? body : body.trimEnd() + ' ✅ ' + today + body.slice(body.trimEnd().length)
  const markdown = prefix + (task.done ? '[ ]' : '[x]') + space + value
  lines[index] = markdown
  return { text: lines.join(''), result: { path, line, done: !task.done, markdown } }
}

export function filterTasks(tasks, today, { status = 'open', due = 'all' } = {}) {
  if (!['open', 'done', 'all'].includes(status)) throw new Error('Invalid task status.')
  if (!['all', 'today', 'overdue', 'due_or_overdue', 'upcoming'].includes(due)) throw new Error('Invalid due filter.')
  const end = new Date(today + 'T00:00:00Z')
  end.setUTCDate(end.getUTCDate() + 7)
  const until = end.toISOString().slice(0, 10)
  return tasks.filter(t => {
    if (status !== 'all' && t.done !== (status === 'done')) return false
    if (due === 'all') return true
    if (!t.due) return false
    if (due === 'today') return t.due === today
    if (due === 'overdue') return t.due < today
    if (due === 'upcoming') return t.due >= today && t.due <= until
    return t.due <= today
  }).map(t => ({
    ...t, due_today: !t.done && t.due === today, overdue: !t.done && !!t.due && t.due < today
  })).sort((a, b) => a.done - b.done || (a.due || '9999-99-99').localeCompare(b.due || '9999-99-99')
    || (a.time || '99:99').localeCompare(b.time || '99:99') || a.path.localeCompare(b.path) || a.line - b.line)
}

export function searchHit(note, text, query) {
  const tokens = query.split(/\s+/)
  const title = note.title.toLowerCase()
  const rel = note.path.toLowerCase()
  const content = text.toLowerCase()
  const count = tokens.filter(t => content.includes(t) || rel.includes(t)).length
  if (!count) return null
  const score = count + 20 * title.includes(query) + 12 * rel.includes(query) + 8 * content.includes(query)
  const snippets = []
  for (const [i, line] of text.split(/\r\n|\r|\n/).entries()) {
    if (tokens.some(t => line.toLowerCase().includes(t))) snippets.push('L' + (i + 1) + ': ' + line.trim().slice(0, 160))
    if (snippets.length === 3) break
  }
  return { ...note, score, snippets, complete: count === tokens.length }
}

export function garden(notes, settings) {
  const targets = new Map()
  const files = new Map()
  const incoming = new Set()
  const counts = new Map()
  const broken = []
  const suggestions = []
  for (const note of notes) {
    const key = stem(note.path).toLowerCase()
    if (!targets.has(key)) targets.set(key, note.path)
    files.set(note.path.slice(0, -3).toLowerCase(), note.path)
    for (const tag of note.tags) counts.set(tag, (counts.get(tag) || 0) + 1)
  }
  const candidates = notes.filter(n => stem(n.path).length >= 4 && !validDate(stem(n.path))).map(note => {
    const mention = stem(note.path)
    const escaped = mention.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&')
    return { mention, target: note.path, pattern: new RegExp('\\b' + escaped + '\\b', 'i') }
  })
  for (const { path: source, links, body } of notes) {
    const linked = new Set()
    for (const link of links) {
      const key = link.replace(/\\/g, '/').replace(/^\/+|\.md$/gi, '').toLowerCase()
      const target = files.get(key) || targets.get(key)
      if (!target) broken.push({ source, target: link })
      else { incoming.add(target); linked.add(target) }
    }
    for (const { target, mention, pattern } of candidates) {
      if (suggestions.length >= 25) break
      if (source !== target && !linked.has(target) && pattern.test(body)) suggestions.push({ source, mention, target })
    }
  }
  const orphans = notes.map(n => n.path).filter(rel =>
    !incoming.has(rel) && rel !== settings.homeNote && rel !== settings.remindersNote &&
    !(path.dirname(rel) === (settings.dailyFolder || '.') && validDate(stem(rel))))
  return {
    orphan_count: orphans.length, orphans: orphans.slice(0, 50),
    broken_link_count: broken.length, broken_links: broken.slice(0, 50), suggested_links: suggestions,
    top_tags: [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 20)
  }
}
