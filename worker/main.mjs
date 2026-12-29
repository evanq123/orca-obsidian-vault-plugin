import path from 'node:path'
import { readNote, revision, rootPath, withRoot } from './files.mjs'
import { layout, run } from './vault.mjs'

const actions = ['overview', 'init', 'inbox', 'daily', 'capture', 'tasks', 'toggleTask',
  'search', 'garden', 'openInOrca', 'openInObsidian']

async function openInOrca(host, root, rel, text) {
  try {
    if (host.has('workspace.list') && host.has('editor.open')) {
      const { workspaces } = await host.call('workspace.list', {})
      const workspace = workspaces.find(w => (!w.hostId || w.hostId === 'local') && w.path === root)
      if (workspace) {
        const workspaceId = workspace.id
        if (host.has('workspace.open')) await host.call('workspace.open', { workspaceId })
        const result = await host.call('editor.open', { workspaceId, path: rel })
        if (result.opened) return { opened: path.join(root, rel) }
      }
    }
  } catch { /* The editor is optional. A local preview also works without a folder project. */ }
  return { opened: false, path: rel, preview: text.slice(0, 16000), truncated: text.length > 16000 }
}

// Windows PowerShell ships with desktop Windows. Only this fixed code is
// interpreted. Pass the URI as data so shell metacharacters cannot change it.
const dispatchUri = `
$ErrorActionPreference = 'Stop'
if (-not [Microsoft.Win32.Registry]::ClassesRoot.OpenSubKey('obsidian')) { exit 1 }
$start = New-Object System.Diagnostics.ProcessStartInfo
$start.FileName = $env:ORCA_OBSIDIAN_URI
$start.UseShellExecute = $true
$start.ErrorDialog = $false
[void][System.Diagnostics.Process]::Start($start)
`

export function uriLaunch(absolute, platform, env) {
  const uri = 'obsidian://open?path=' + encodeURIComponent(absolute)
  const options = { timeout: 5000, windowsHide: true, shell: false }
  if (platform === 'win32') {
    const root = env.SystemRoot || env.SYSTEMROOT || env.WINDIR
    if (!root || !/^[A-Za-z]:[\\/]/.test(root)) return { uri }
    const opener = path.win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', dispatchUri]
    return { uri, opener, args, options: { ...options, env: { ...env, ORCA_OBSIDIAN_URI: uri } } }
  }
  const opener = { linux: '/usr/bin/xdg-open', darwin: '/usr/bin/open' }[platform]
  return { uri, opener, args: [uri], options }
}

// Only an explicit open action for a validated local note or the vault reaches here.
async function openInObsidian(root, rel) {
  const absolute = rel ? path.join(root, rel) : root
  const { uri, opener, args, options } = uriLaunch(absolute, process.platform, process.env)
  if (opener) {
    try {
      const { execFile } = await import('node:child_process')
      const opened = await new Promise(resolve => {
        execFile(opener, args, options, error => resolve(!error))
      })
      if (opened) return { opened: absolute }
    } catch { /* Show a manual fallback below. */ }
  }
  return { opened: false, path: absolute, uri }
}

async function request(orca, action, input = {}) {
  const settings = await orca.settings.get()
  const configured = settings.vaultPath?.trim()
  if (!configured) {
    if (action === 'overview') return { exists: false, vault: '' }
    throw new Error('Set the vault folder in plugin settings.')
  }
  const root = rootPath(configured)
  const options = layout(settings)
  const scope = revision(JSON.stringify([root, options]))
  if (input.scope && input.scope !== scope) throw new Error('Vault settings changed. Refresh before continuing.')
  const result = withRoot(root, action === 'init', dir => {
    if (action === 'openInObsidian' && !input.path) return openInObsidian(root)
    if (action === 'openInOrca' || action === 'openInObsidian') {
      const rel = input.path ?? options.homeNote
      const note = readNote(dir, rel)
      if (!note) throw new Error('Note not found. Refresh and check your note paths.')
      return action === 'openInOrca' ? openInOrca(orca.host, root, rel, note.text) : openInObsidian(root, rel)
    }
    return run(dir, root, options, action, input)
  })
  if (action === 'overview') return { scope, ...(result ?? { exists: false, vault: root }) }
  if (!result) throw new Error('Vault folder missing. Refresh to initialize it.')
  if (action === 'init' || action === 'capture') {
    try {
      if (orca.host.has('notifications.show')) {
        const body = action === 'init' ? 'Vault folder ready' : 'Saved to ' + result.path
        await orca.host.call('notifications.show', { title: 'Obsidian Vault', body })
      }
    } catch { /* A notification failure must never cause a duplicate capture. */ }
  }
  return result
}

/** @type {import('orca/worker').Activate} */
export default function activate(orca) {
  for (const action of actions) orca.panels.handle('vault.' + action, input => request(orca, action, input))
}
