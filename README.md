# Obsidian Vault for Orca

This native v2 sidebar reads and writes local UTF-8 Markdown with Orca's bundled Node worker.
Orca 1.4.248 or later is required. No checkout, helper CLI, Python, model, service or Obsidian installation is needed.

## Install from the catalog

1. Open **Settings → Plugins**, enable plugins and open **⋯ → Catalog sources** beside **Add plugin**.
2. Add `https://github.com/evanq123/orca-obsidian-vault-plugin.git` with the default ref. Review the source before trusting it.
3. Find **Obsidian Vault** in the **Obsidian Vault for Orca** catalog. Verify the publisher, commit and permissions, then install and approve. A trusted worker runs code on your computer. Git installs need Git on the host. No separate Node.js, npm, Google Cloud CLI or service is required.
4. Open **Obsidian Vault** using the book icon in the sidebar. Keep automatic plugin updates enabled for future releases.

## Updates

Catalog installs follow versioned releases pinned by commit and content hash. Orca checks periodically and waits at least 12 hours after first seeing a custom catalog release before applying it automatically. New access or a repository change requires review. A disabled plugin or a version you rolled back from will not update automatically to that version.

Alternatively, run these commands inside a compatible Orca terminal. Review each approval prompt and repeat the command with the exact fingerprint it supplies before proceeding.

```sh
orca plugin catalog add evanq123/orca-obsidian-vault-plugin
orca plugin install evanq123.obsidian-vault --catalog https://github.com/evanq123/orca-obsidian-vault-plugin.git
```

Direct Git and folder installations do not follow catalog auto-updates. Adding the catalog alone does not convert an existing installation. Record your folder settings before switching. Disable a folder install before enabling the catalog copy and select the same vault in its settings. Do not run both on the same notes.

For an offline installation, download the ZIP and SHA-256 sidecar from [Releases](https://github.com/evanq123/orca-obsidian-vault-plugin/releases), verify the checksum, extract into a clean directory and select **From a folder**. Folder installs use `local.obsidian-vault` and have separate storage from `evanq123.obsidian-vault`.

Review the fingerprint and grants before approving. A trusted worker runs
with your OS account's access. The sidebar uses plugin settings, save notifications,
workspace listing and workspace/editor opening. Orca groups the latter operations under
`workspace:read` and `workspace:write`. Only install code you trust.

## Choose a vault

Set **Vault folder** under Settings → Plugins → Obsidian Vault to an absolute local
path or a path starting with `~/`. Press **Refresh**. Existing folders work immediately.
**Initialize vault** creates a missing folder only. No starter notes or application
configuration are installed. Never point the plugin at a filesystem root or your entire home.

- Adjust inbox and daily folders or leave either blank to use the vault root.
  With a root inbox, all top-level notes appear there. Paths use forward slashes.
- Set the home and reminders paths to relative Markdown filenames. Home is optional.
  A reminder creates the configured note on first use. The default folders and note
  names are configurable.
- The templates folder is excluded from scans. Clear the setting to include it.
  Configure the daily template path separately, or clear it to begin with a date heading.
  Only new daily notes expand `{{date}}` and `{{title}}`.
- **+** saves an inbox note, a timestamped daily entry or a one-line reminder.
  Use local calendar dates and 24-hour times. Repeat markers are metadata only.
  The panel does not schedule alerts or run background jobs.
- Search scans the vault. **Vault health** checks wikilinks, orphans and suggested links.
  Hidden paths, symbolic links, hard-linked files and non-UTF-8 notes are skipped.
- Add the vault itself as a local Orca folder project for editor tabs. Otherwise
  notes open in a plain-text preview limited to 16,000 characters. **Open in Obsidian**
  uses the registered Obsidian URI handler on Windows, Linux and macOS. Windows uses
  built-in Windows PowerShell to call the system launcher without opening a console.
  If dispatch fails, the sidebar displays the path for manual opening. A successful
  handoff does not confirm that Obsidian recognized the vault.

Saves use a temporary sibling file and a per-note lock. Refresh after a conflict before
retrying. As with any file-based editor, avoid simultaneous writes from other programs,
which do not share the lock. A crash can leave an empty hidden `.orca-*.lock` directory.
Check that no worker is saving before removing a stale lock.

## Development

Run `npm ci --ignore-scripts`, `npm test` and `npm run package` with Node.js 24. Tests use temporary vaults. The ZIP contains only the README, manifest, sidebar and worker.

## Publish a plugin release

Bump the versions in the manifest, package and lockfile together. Commit the reviewed changes on main. Run `orca plugin release-entry .` with a compatible Orca CLI on that commit and review the output. As owner, run **Release Obsidian Vault** on main with the matching `vX.Y.Z` tag and reviewed `contentHash`.

The workflow runs verification, checks the tree hash, publishes the ZIP and checksum, downloads both for comparison, then commits the catalog separately. The tag identifies the plugin commit before the catalog update. Keep the earlier releases for older hosts. If publication succeeds but the catalog push fails, recover the release entry from the tagged commit and prepend it to the catalog after validation. Never move a published tag.
