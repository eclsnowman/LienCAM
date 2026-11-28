'use strict'

// LienCAM adds itself to the AI apps on this computer (WO-3350, opt in).
//
// Behaviour adapted from SolidCraft (upstream pin
// 29acaf8642e987f02679ead4c3bde7f57e4cb514, v0.22.1 #6388,
// crates/engine/src/agent_setup.rs and crates/ui-egui/src/ai_connect.rs),
// MIT OR Apache-2.0. Its rules, written fresh here for LienCAM's stdio shim:
// add one MCP entry to each installed client, refresh a stale path, remove the
// entry on opt-out, never touch an entry the user edited, never run in an
// automated run.
//
// Ownership: LienCAM records, in its own user-data folder, the exact entry it
// wrote to each client file. An entry is ours only while it still matches that
// record; anything else under the name "liencam" (the user's hand-made entry,
// or ours after the user changed it) is left alone and reported. A file that
// does not parse is left exactly as found. Every write goes to a temp file in
// the same folder and is renamed over the original; the first time LienCAM
// writes a file that already existed, a copy of the original is kept in
// LienCAM's folder (backups/).
//
// Codex keeps TOML. Without a TOML parser this module edits only the one
// [mcp_servers.liencam] table it wrote, found by its header, and treats any
// other mention of mcp_servers.liencam as the user's.

const { existsSync } = require('node:fs')
const { mkdir, readFile } = require('node:fs/promises')
const { writeFileAtomic: writeAtomic } = require('../userDataFs.cjs')
const os = require('node:os')
const path = require('node:path')

const SERVER_NAME = 'liencam'
const STATE_VERSION = 1
// Rides in the entry's env so a person reading the client's file can tell who wrote it.
const MARKER = Object.freeze({ LIENCAM_MCP_ADDED_BY: 'LienCAM Settings' })

// Where each client keeps its user-level MCP servers. Windows first; macOS and
// Linux where the client's own documentation states the path. Claude Desktop has
// no Linux build.
function clientTargets({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  const roaming = env.APPDATA || path.join(home, 'AppData', 'Roaming')
  const macSupport = path.join(home, 'Library', 'Application Support')
  const xdgConfig = env.XDG_CONFIG_HOME || path.join(home, '.config')
  const codexHome = env.CODEX_HOME || path.join(home, '.codex')
  const appDir = platform === 'win32' ? roaming : platform === 'darwin' ? macSupport : xdgConfig
  const claudeDesktopDir = platform === 'win32' ? path.join(roaming, 'Claude') : platform === 'darwin' ? path.join(macSupport, 'Claude') : null
  return [
    {
      id: 'claude-desktop',
      name: 'Claude Desktop',
      file: claudeDesktopDir === null ? null : path.join(claudeDesktopDir, 'claude_desktop_config.json'),
      installedWhen: claudeDesktopDir,
      format: 'json',
      key: 'mcpServers',
      unsupported: claudeDesktopDir === null ? 'Claude Desktop has no Linux version' : null,
    },
    {
      id: 'claude-code',
      name: 'Claude Code',
      file: path.join(home, '.claude.json'),
      installedWhen: path.join(home, '.claude.json'),
      format: 'json',
      key: 'mcpServers',
      stdioType: true,
      unsupported: null,
    },
    {
      id: 'codex',
      name: 'Codex',
      file: path.join(codexHome, 'config.toml'),
      installedWhen: codexHome,
      format: 'toml',
      unsupported: null,
    },
    {
      id: 'cursor',
      name: 'Cursor',
      file: path.join(home, '.cursor', 'mcp.json'),
      installedWhen: path.join(home, '.cursor'),
      format: 'json',
      key: 'mcpServers',
      unsupported: null,
    },
    {
      id: 'vscode',
      name: 'VS Code',
      file: path.join(appDir, 'Code', 'User', 'mcp.json'),
      installedWhen: path.join(appDir, 'Code', 'User'),
      format: 'json',
      key: 'servers',
      stdioType: true,
      unsupported: null,
    },
  ]
}

/**
 * The environment this run registers into. Automated runs (tests, CI,
 * Playwright, evidence and rehearsal launches) write nothing, unless
 * LIENCAM_MCP_CLIENT_ROOT names a fake home: then every client path is under
 * that folder and the run may write there and nowhere else.
 */
function registrationEnvironment({ env = process.env, argv = process.argv, platform = process.platform, home = os.homedir() } = {}) {
  const fakeRoot = env.LIENCAM_MCP_CLIENT_ROOT?.trim()
  if (fakeRoot) {
    const root = path.resolve(fakeRoot)
    return {
      automated: false,
      platform,
      home: root,
      env: { APPDATA: path.join(root, 'AppData', 'Roaming'), XDG_CONFIG_HOME: path.join(root, '.config') },
    }
  }
  return { automated: isAutomatedRun({ env, argv }), platform, home, env }
}

function isAutomatedRun({ env = process.env, argv = process.argv } = {}) {
  if (env.CI || env.VITEST || env.NODE_ENV === 'test' || env.LIENCAM_AUTOMATION === '1') return true
  if (env.LIENCAM_USER_DATA_DIR || env.LIENCAM_EVIDENCE_TRACE === '1' || env.PLAYWRIGHT_TEST_BASE_URL) return true
  // Playwright's Electron launcher passes these; a person double-clicking LienCAM does not.
  return argv.some((arg) => /^--(remote-debugging-port|inspect(-brk)?)(=|$)/.test(arg) || arg === '--wo958-evidence')
}

/**
 * The command a client runs to reach LienCAM: LienCAM's own executable as Node,
 * the stdio shim, and this profile's endpoint file. Returns { unsupported } when
 * the executable path changes on every launch, so no entry would stay valid.
 */
function launcherEntry({ execPath, script, endpointFile, appImage, portableFile }) {
  if (appImage) return { unsupported: 'the AppImage runs from a new folder every launch; add LienCAM by hand (WO-3010 desk check)' }
  if (portableFile) return { unsupported: 'the portable LienCAM runs from a new folder every launch; use the installed version' }
  return {
    command: execPath,
    args: [script, '--endpoint', endpointFile],
    env: { ELECTRON_RUN_AS_NODE: '1', ...MARKER },
  }
}

function jsonEntry(target, entry) {
  return target.stdioType
    ? { type: 'stdio', command: entry.command, args: [...entry.args], env: { ...entry.env } }
    : { command: entry.command, args: [...entry.args], env: { ...entry.env } }
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

// ---- JSON clients -----------------------------------------------------------

function parseJsonFile(text) {
  if (text === null || text.trim() === '') return { ok: true, data: {} }
  try {
    const data = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
    return isPlainObject(data) ? { ok: true, data } : { ok: false }
  } catch {
    return { ok: false }
  }
}

function formatJsonLike(original, data) {
  const indentMatch = original === null ? null : /\n([ \t]+)"/.exec(original)
  const indent = indentMatch === null ? 2 : indentMatch[1]
  const eol = original !== null && original.includes('\r\n') ? '\r\n' : '\n'
  const body = JSON.stringify(data, null, indent).replace(/\n/g, eol)
  const bom = original !== null && original.charCodeAt(0) === 0xfeff ? '﻿' : ''
  return bom + body + (original === null || /\r?\n$/.test(original) ? eol : '')
}

const jsonFormat = {
  read(target, text) {
    const parsed = parseJsonFile(text)
    if (!parsed.ok) return { ok: false }
    const servers = parsed.data[target.key]
    if (servers !== undefined && !isPlainObject(servers)) return { ok: false }
    const present = servers !== undefined && Object.prototype.hasOwnProperty.call(servers, SERVER_NAME)
    return { ok: true, data: parsed.data, current: present ? canonical(servers[SERVER_NAME]) : null }
  },
  wanted(target, entry) {
    return canonical(jsonEntry(target, entry))
  },
  put(target, text, read, entry) {
    const data = read.data
    const servers = isPlainObject(data[target.key]) ? data[target.key] : (data[target.key] = {})
    servers[SERVER_NAME] = jsonEntry(target, entry)
    return formatJsonLike(text, data)
  },
  remove(target, text, read) {
    delete read.data[target.key][SERVER_NAME]
    return formatJsonLike(text, read.data)
  },
}

// ---- Codex (TOML) -------------------------------------------------------------

const TOML_HEADER = /^\s*\[\s*mcp_servers\s*\.\s*("liencam"|'liencam'|liencam)\s*\]\s*(#.*)?$/
const TOML_ANY_MENTION = /mcp_servers\s*\.\s*("liencam"|'liencam'|liencam)\b/
const TOML_TABLE = /^\s*\[/

function tomlLines(text) {
  return text === null ? [] : text.split(/\r?\n/)
}

function tomlBlock(entry) {
  const env = Object.entries(entry.env).map(([key, value]) => `${key} = ${JSON.stringify(value)}`).join(', ')
  return [
    `[mcp_servers.${SERVER_NAME}]`,
    `command = ${JSON.stringify(entry.command)}`,
    `args = [${entry.args.map((arg) => JSON.stringify(arg)).join(', ')}]`,
    `env = { ${env} }`,
  ]
}

const tomlFormat = {
  read(target, text) {
    const lines = tomlLines(text)
    const headers = []
    lines.forEach((line, index) => { if (TOML_HEADER.test(line)) headers.push(index) })
    const mentions = lines.filter((line) => TOML_ANY_MENTION.test(line) && !TOML_HEADER.test(line)).length
    if (headers.length === 0) {
      // Defined some other way (dotted keys, a sub-table): the user's, never ours.
      return { ok: true, lines, start: -1, end: -1, current: mentions > 0 ? 'foreign' : null }
    }
    if (headers.length > 1 || mentions > 0) return { ok: true, lines, start: -1, end: -1, current: 'foreign' }
    const start = headers[0]
    let end = start + 1
    while (end < lines.length && !TOML_TABLE.test(lines[end])) end += 1
    while (end > start + 1 && lines[end - 1].trim() === '') end -= 1
    const current = lines.slice(start, end).map((line) => line.trim()).join('\n')
    return { ok: true, lines, start, end, current }
  },
  wanted(_target, entry) {
    return tomlBlock(entry).join('\n')
  },
  put(_target, text, read, entry) {
    const eol = text !== null && text.includes('\r\n') ? '\r\n' : '\n'
    const block = tomlBlock(entry)
    if (read.start >= 0) {
      const lines = [...read.lines]
      lines.splice(read.start, read.end - read.start, ...block)
      return lines.join(eol)
    }
    const existing = text === null ? '' : text
    if (existing.trim() === '') return block.join(eol) + eol
    // A blank line, then LienCAM's table at the end of the file.
    return (existing.endsWith('\n') ? existing : existing + eol) + eol + block.join(eol) + eol
  },
  remove(_target, text, read) {
    const eol = text.includes('\r\n') ? '\r\n' : '\n'
    const lines = [...read.lines]
    let from = read.start
    // Take the blank line LienCAM put in front of its table with it.
    if (from > 0 && lines[from - 1].trim() === '') from -= 1
    lines.splice(from, read.end - from)
    return lines.join(eol)
  },
}

const FORMATS = { json: jsonFormat, toml: tomlFormat }

// ---- files and state --------------------------------------------------------

async function readText(file) {
  try {
    return await readFile(file, 'utf8')
  } catch (error) {
    if (error && error.code === 'ENOENT') return null
    throw error
  }
}

async function readState(stateFile) {
  const text = await readText(stateFile).catch(() => null)
  const parsed = text === null ? null : parseJsonFile(text)
  const clients = parsed?.ok && isPlainObject(parsed.data.clients) ? parsed.data.clients : {}
  return { version: STATE_VERSION, clients: { ...clients } }
}

async function writeState(stateFile, state) {
  await mkdir(path.dirname(stateFile), { recursive: true })
  await writeAtomic(stateFile, `${JSON.stringify(state, null, 2)}\n`)
}

async function keepOriginal(target, file, original, backupDir) {
  if (original === null) return null
  const backup = path.join(backupDir, `${target.id}-${path.basename(file)}`)
  if (existsSync(backup)) return backup
  await mkdir(backupDir, { recursive: true })
  await writeAtomic(backup, await readFile(file))
  return backup
}

function plain(error) {
  return String(error && error.message ? error.message : error).replace(/[\r\n]+/g, ' ').trim()
}

const NOT_PARSED = 'its settings file does not parse, so LienCAM left it exactly as found'

/** Rewrite `file` with `edit(text, read)`; re-read first so a client that saved meanwhile is not overwritten. */
async function rewrite(file, format, target, firstText, edit) {
  const again = await readText(file)
  if (again !== firstText) {
    const reread = format.read(target, again)
    if (!reread.ok) return { conflict: NOT_PARSED }
    return { text: edit(again, reread), original: again, read: reread, changed: true }
  }
  return null
}

// ---- one client -------------------------------------------------------------

async function addTo(target, entry, record, ctx) {
  const format = FORMATS[target.format]
  const text = await readText(target.file)
  const read = format.read(target, text)
  if (!read.ok) return { status: 'failed', detail: NOT_PARSED }
  const wanted = format.wanted(target, entry)
  const ours = record !== null && record.file === target.file
  if (read.current === null) {
    if (ours) return { status: 'skipped', detail: 'you removed LienCAM\'s entry, so LienCAM did not put it back', keep: record }
  } else if (!ours || read.current !== record.fingerprint) {
    return {
      status: 'skipped',
      detail: ours ? 'you edited LienCAM\'s entry, so LienCAM left it alone' : 'it already has a "liencam" entry LienCAM did not write; left alone',
      keep: ours ? record : null,
    }
  } else if (read.current === wanted) {
    return { status: 'up to date', detail: '', keep: record }
  }
  const refreshing = read.current !== null
  let original = text
  let next = format.put(target, text, read, entry)
  const fresh = await rewrite(target.file, format, target, text, (t, r) => {
    if (r.current !== read.current) throw Object.assign(new Error('changed while LienCAM was writing'), { retryLater: true })
    return format.put(target, t, r, entry)
  }).catch((error) => (error.retryLater ? { conflict: 'it changed while LienCAM was writing; try again' } : Promise.reject(error)))
  if (fresh?.conflict) return { status: 'failed', detail: fresh.conflict, keep: record }
  if (fresh) { next = fresh.text; original = fresh.original }
  await mkdir(path.dirname(target.file), { recursive: true })
  // The copy is of the user's original: only the first write to this file makes one.
  const backup = record !== null && record.file === target.file ? record.backup ?? null : await keepOriginal(target, target.file, original, ctx.backupDir)
  await writeAtomic(target.file, next)
  return {
    status: refreshing ? 'refreshed' : 'added',
    detail: refreshing ? 'the path to LienCAM had changed' : '',
    keep: { file: target.file, fingerprint: wanted, backup, createdFile: record?.createdFile ?? original === null },
  }
}

async function removeFrom(target, record) {
  const format = FORMATS[target.format]
  const file = record.file
  const text = await readText(file)
  if (text === null) return { status: 'removed', detail: 'its settings file is gone' }
  const read = format.read(target, text)
  if (!read.ok) return { status: 'failed', detail: NOT_PARSED, keep: record }
  if (read.current === null) return { status: 'removed', detail: 'the entry was already gone' }
  if (read.current !== record.fingerprint) return { status: 'skipped', detail: 'you edited LienCAM\'s entry, so LienCAM left it in place' }
  let next = format.remove(target, text, read)
  const fresh = await rewrite(file, format, target, text, (t, r) => {
    if (r.current !== record.fingerprint) throw Object.assign(new Error('changed'), { retryLater: true })
    return format.remove(target, t, r)
  }).catch((error) => (error.retryLater ? { conflict: 'it changed while LienCAM was writing; try again' } : Promise.reject(error)))
  if (fresh?.conflict) return { status: 'failed', detail: fresh.conflict, keep: record }
  if (fresh) next = fresh.text
  await writeAtomic(file, next)
  return { status: 'removed', detail: '' }
}

/**
 * Bring every client in line with the switch. ON adds or refreshes LienCAM's
 * entry where a client is installed; OFF removes only entries LienCAM wrote and
 * the user did not change. With the switch off and nothing recorded, nothing at
 * all is read or written outside LienCAM's folder.
 *
 * Returns { enabled, automated, results: [{ id, name, status, detail }] } with
 * status one of: added, refreshed, up to date, removed, skipped, not installed,
 * not supported, failed, nothing to remove.
 */
async function syncClientRegistrations({ enabled, targets, entry, stateFile, backupDir, automated }) {
  if (automated) {
    return {
      enabled,
      automated: true,
      results: targets.map((t) => ({ id: t.id, name: t.name, status: 'skipped', detail: 'automated run: LienCAM writes no AI app settings' })),
    }
  }
  const state = await readState(stateFile)
  const hadRecords = Object.keys(state.clients).length > 0
  if (!enabled && !hadRecords) {
    return { enabled, automated: false, results: targets.map((t) => ({ id: t.id, name: t.name, status: 'nothing to remove', detail: '' })) }
  }
  const ctx = { backupDir }
  const results = []
  for (const target of targets) {
    const record = isPlainObject(state.clients[target.id]) ? state.clients[target.id] : null
    let outcome
    try {
      if (!enabled) {
        outcome = record === null ? { status: 'nothing to remove', detail: '' } : await removeFrom(target, record)
      } else if (target.unsupported) {
        outcome = { status: 'not supported', detail: target.unsupported, keep: record }
      } else if (entry.unsupported) {
        outcome = { status: 'not supported', detail: entry.unsupported, keep: record }
      } else if (!existsSync(target.installedWhen)) {
        outcome = { status: 'not installed', detail: '', keep: record }
      } else {
        outcome = await addTo(target, entry, record, ctx)
      }
    } catch (error) {
      outcome = { status: 'failed', detail: plain(error), keep: record }
    }
    if (outcome.keep) state.clients[target.id] = outcome.keep
    else delete state.clients[target.id]
    results.push({ id: target.id, name: target.name, status: outcome.status, detail: outcome.detail })
  }
  if (hadRecords || Object.keys(state.clients).length > 0) await writeState(stateFile, state)
  return { enabled, automated: false, results }
}

module.exports = {
  SERVER_NAME,
  clientTargets,
  isAutomatedRun,
  launcherEntry,
  registrationEnvironment,
  syncClientRegistrations,
}
