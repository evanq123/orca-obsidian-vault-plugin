import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'

const { O_RDONLY, O_NOFOLLOW = 0, O_DIRECTORY = 0, O_NONBLOCK = 0 } = fs.constants
const lstat = file => fs.lstatSync(file, { throwIfNoEntry: false })
const unsafe = () => new Error('Refusing an unsafe path, symlink or file outside vault.')
const conflict = () => new Error('Note changed or busy. Refresh before retrying.')
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

export function rootPath(value) {
  const raw = value.startsWith('~/') ? path.join(os.homedir(), value.slice(2)) : value
  if (!path.isAbsolute(raw) || raw.startsWith('\\\\') || raw.startsWith('//') || raw.includes('\0')) {
    throw new Error('Set an absolute local vault path in plugin settings.')
  }
  const root = path.resolve(raw)
  if (root === path.parse(root).root || root === os.homedir()) throw unsafe()
  return root
}

export function relative(value, folder = false) {
  if (folder && value === '') return ''
  if (typeof value !== 'string' || value.split('/').some(part =>
    !part || part.startsWith('.') || /[\\:\x00-\x1f]|[. ]$/.test(part) ||
    (process.platform === 'win32' && /^(con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part))
  )) throw unsafe()
  if (!folder && !/\.md$/i.test(value)) throw new Error('Expected a Markdown note (.md).')
  return value
}

// Keep directory descriptors open during access. On Linux, even a replacement of
// a parent with a symlink cannot redirect subsequent operations through that name.
function directory(dir, create, visit) {
  let stat = lstat(dir)
  if (!stat && create) {
    try { fs.mkdirSync(dir, { mode: 0o700 }) }
    catch (error) { if (error.code !== 'EEXIST') throw error }
    stat = lstat(dir)
  }
  if (!stat) return undefined
  if (!stat.isDirectory()) throw unsafe()
  if (process.platform !== 'linux') return visit(dir)
  const fd = fs.openSync(dir, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
  try { return visit('/proc/self/fd/' + fd) }
  finally { fs.closeSync(fd) }
}

function descend(dir, parts, create, visit) {
  if (!parts.length) return visit(dir)
  return directory(path.join(dir, parts[0]), create, next => descend(next, parts.slice(1), create, visit))
}

export function withRoot(root, init, visit) {
  const base = path.parse(root).root
  return descend(base, root.slice(base.length).split(path.sep), init, visit)
}

function fileInfo(file) {
  const info = lstat(file)
  if (info && (!info.isFile() || info.nlink !== 1)) throw unsafe()
  return info
}

function snapshot(file) {
  const info = fileInfo(file)
  if (!info) return undefined
  const fd = fs.openSync(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
  try {
    const stat = fs.fstatSync(fd)
    if (!stat.isFile() || stat.nlink !== 1 || stat.ino !== info.ino || stat.dev !== info.dev) throw unsafe()
    const bytes = fs.readFileSync(fd)
    if (bytes.includes(0)) throw Object.assign(new Error('Expected a UTF-8 Markdown note.'), { code: 'ERR_ENCODING_INVALID_ENCODED_DATA' })
    return { text: decoder.decode(bytes), stat }
  } finally { fs.closeSync(fd) }
}

export function readNote(dir, rel) {
  const parts = relative(rel).split('/')
  const name = parts.pop()
  return descend(dir, parts, false, parent => snapshot(path.join(parent, name)))
}

export function scan(dir, visit, prefix = '') {
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    const rel = prefix + entry.name
    if (entry.name.startsWith('.') || /[\\:\x00-\x1f]|[. ]$/.test(entry.name)) continue
    const file = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      directory(file, false, child => scan(child, visit, rel + '/'))
    } else if (entry.isFile() && /\.md$/i.test(entry.name) && lstat(file)?.nlink === 1) {
      try {
        const note = snapshot(file)
        if (note) visit({ path: rel, ...note })
      } catch (error) {
        if (error.code !== 'ENOENT' && error.code !== 'ERR_ENCODING_INVALID_ENCODED_DATA') throw error
      }
    }
  }
}

export function revision(text) {
  return createHash('sha256').update(text).digest('hex')
}

// Synchronous transactions serialize requests in this worker. The exclusive
// sibling lock also prevents lost updates between separate plugin workers.
export function edit(dir, rel, change, { create = true } = {}) {
  const parts = relative(rel).split('/')
  const name = parts.pop()
  const edited = descend(dir, parts, create, parent => {
    const file = path.join(parent, name)
    const lock = path.join(parent, '.orca-' + revision(name) + '.lock')
    try { fs.mkdirSync(lock, { mode: 0o700 }) }
    catch (error) {
      if (error.code === 'EEXIST') throw conflict()
      throw error
    }
    try {
      const before = snapshot(file)
      if (!before && !create) throw new Error('Note not found.')
      const { text, result } = change(before?.text)
      if (text === before?.text) return result
      const temp = path.join(parent, '.orca-' + randomUUID() + '.tmp')
      const fd = fs.openSync(temp, 'wx', 0o600)
      try {
        try {
          fs.writeFileSync(fd, text)
          if (before && process.platform !== 'win32') fs.fchmodSync(fd, before.stat.mode & 0o777)
          fs.fsyncSync(fd)
        } finally { fs.closeSync(fd) }
        if (before) {
          const now = fileInfo(file)
          if (!now || ['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs'].some(key => now[key] !== before.stat[key])) {
            throw conflict()
          }
          fs.renameSync(temp, file)
        } else {
          // Never overwrite a file created by another editor since the read.
          fs.linkSync(temp, file)
        }
      } finally { fs.rmSync(temp, { force: true }) }
      return result
    } finally { fs.rmdirSync(lock) }
  })
  if (!create && !edited) throw new Error('Note not found.')
  return edited
}
