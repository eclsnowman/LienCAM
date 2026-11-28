// WO-3350: LienCAM adds itself to the AI apps on this computer (opt in).
//
// Every client here is a fake one in a temp folder: the real module
// (electron/mcp/clientRegistration.cjs) resolves each client's documented path
// under a fake home and writes there. Nothing touches this computer's real
// client settings.

import { createRequire } from 'node:module'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)

interface Target { id: string; name: string; file: string | null; installedWhen: string | null; unsupported: string | null }
interface Result { id: string; name: string; status: string; detail: string }
interface Entry { command?: string; args?: string[]; env?: Record<string, string>; unsupported?: string }
const reg = require('../../../electron/mcp/clientRegistration.cjs') as {
  SERVER_NAME: string
  clientTargets: (options: { platform: string; env: Record<string, string | undefined>; home: string }) => Target[]
  isAutomatedRun: (options: { env: Record<string, string | undefined>; argv: string[] }) => boolean
  launcherEntry: (options: { execPath: string; script: string; endpointFile: string; appImage?: string; portableFile?: string }) => Entry
  registrationEnvironment: (options: { env: Record<string, string | undefined>; argv: string[]; platform: string; home: string }) => {
    automated: boolean; platform: string; home: string; env: Record<string, string | undefined>
  }
  syncClientRegistrations: (options: {
    enabled: boolean; targets: Target[]; entry: Entry; stateFile: string; backupDir: string; automated: boolean
  }) => Promise<{ enabled: boolean; automated: boolean; results: Result[] }>
}

let root: string
let home: string
let lienData: string
let targets: Target[]

const ENTRY = reg.launcherEntry({
  execPath: 'E:\\Programs\\LienCAM\\LienCAM.exe',
  script: 'E:\\Programs\\LienCAM\\resources\\app.asar.unpacked\\electron\\mcp\\liencam-mcp.cjs',
  endpointFile: 'D:\\Profile\\LienCAM\\mcp\\endpoint.json',
})
const MOVED = reg.launcherEntry({
  execPath: 'D:\\Apps\\LienCAM\\LienCAM.exe',
  script: 'D:\\Apps\\LienCAM\\resources\\app.asar.unpacked\\electron\\mcp\\liencam-mcp.cjs',
  endpointFile: 'D:\\Profile\\LienCAM\\mcp\\endpoint.json',
})

const file = (id: string) => targets.find((t) => t.id === id)!.file!
const read = (id: string) => readFileSync(file(id), 'utf8')
const json = (id: string) => JSON.parse(read(id))
const statusOf = (results: Result[], id: string) => results.find((r) => r.id === id)!

function sync(enabled: boolean, entry: Entry = ENTRY, automated = false) {
  return reg.syncClientRegistrations({
    enabled, targets, entry, automated,
    stateFile: path.join(lienData, 'mcp', 'client-registrations.json'),
    backupDir: path.join(lienData, 'mcp', 'backups'),
  })
}

/** Install every fake client the way a real install leaves its folder (Windows layout). */
function installAll() {
  mkdirSync(path.join(home, 'AppData', 'Roaming', 'Claude'), { recursive: true })
  writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ numStartups: 4, mcpServers: { github: { command: 'gh-mcp' } } }, null, 2) + '\n')
  mkdirSync(path.join(home, '.codex'), { recursive: true })
  writeFileSync(path.join(home, '.codex', 'config.toml'), 'model = "gpt-5"\n\n[mcp_servers.docs]\ncommand = "docs-mcp"\n')
  mkdirSync(path.join(home, '.cursor'), { recursive: true })
  mkdirSync(path.join(home, 'AppData', 'Roaming', 'Code', 'User'), { recursive: true })
  writeFileSync(path.join(home, 'AppData', 'Roaming', 'Code', 'User', 'mcp.json'), '{\n    "servers": {}\n}\n')
}

/** Every file under the fake home, with its bytes, so "nothing written" is checked byte for byte. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (d: string) => {
    for (const name of readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, name.name)
      if (name.isDirectory()) walk(p)
      else out[path.relative(dir, p)] = readFileSync(p, 'utf8')
    }
  }
  walk(dir)
  return out
}

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'wo3350-'))
  home = path.join(root, 'home')
  lienData = path.join(root, 'liencam-userdata')
  mkdirSync(home, { recursive: true })
  const env = reg.registrationEnvironment({ env: { LIENCAM_MCP_CLIENT_ROOT: home }, argv: [], platform: 'win32', home: '/nowhere' })
  targets = reg.clientTargets({ platform: env.platform, env: env.env, home: env.home })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('WO-3350 client registration', () => {
  it('lists the five clients at their Windows paths under the given home', () => {
    expect(targets.map((t) => t.name)).toEqual(['Claude Desktop', 'Claude Code', 'Codex', 'Cursor', 'VS Code'])
    expect(file('claude-desktop')).toBe(path.join(home, 'AppData', 'Roaming', 'Claude', 'claude_desktop_config.json'))
    expect(file('claude-code')).toBe(path.join(home, '.claude.json'))
    expect(file('codex')).toBe(path.join(home, '.codex', 'config.toml'))
    expect(file('cursor')).toBe(path.join(home, '.cursor', 'mcp.json'))
    expect(file('vscode')).toBe(path.join(home, 'AppData', 'Roaming', 'Code', 'User', 'mcp.json'))
  })

  it('OFF with nothing recorded writes nothing anywhere, LienCAM folder included', async () => {
    installAll()
    const before = snapshot(root)
    const report = await sync(false)
    expect(report.results.every((r) => r.status === 'nothing to remove')).toBe(true)
    expect(snapshot(root)).toEqual(before)
  })

  it('ON adds one entry per installed client, keeps the user\'s other entries, and says what it did', async () => {
    installAll()
    const report = await sync(true)
    expect(report.results.map((r) => [r.name, r.status])).toEqual([
      ['Claude Desktop', 'added'], ['Claude Code', 'added'], ['Codex', 'added'], ['Cursor', 'added'], ['VS Code', 'added'],
    ])
    expect(json('claude-desktop').mcpServers.liencam).toEqual({ command: ENTRY.command, args: ENTRY.args, env: ENTRY.env })
    const code = json('claude-code')
    expect(code.numStartups).toBe(4)
    expect(code.mcpServers.github).toEqual({ command: 'gh-mcp' })
    expect(code.mcpServers.liencam).toEqual({ type: 'stdio', command: ENTRY.command, args: ENTRY.args, env: ENTRY.env })
    expect(json('vscode').servers.liencam.type).toBe('stdio')
    expect(read('vscode')).toMatch(/^\{\n {4}"servers"/) // the file's own 4-space indent kept
    expect(json('cursor').mcpServers.liencam.command).toBe(ENTRY.command)
    const toml = read('codex')
    expect(toml.startsWith('model = "gpt-5"\n\n[mcp_servers.docs]\ncommand = "docs-mcp"\n\n[mcp_servers.liencam]\n')).toBe(true)
    expect(toml).toContain('command = "E:\\\\Programs\\\\LienCAM\\\\LienCAM.exe"')
    expect(toml).toContain('env = { ELECTRON_RUN_AS_NODE = "1", LIENCAM_MCP_ADDED_BY = "LienCAM Settings" }')
    // The shim gets this profile's endpoint file, LienCAM's executable runs it as Node.
    expect(ENTRY.args).toEqual([expect.stringMatching(/liencam-mcp\.cjs$/), '--endpoint', expect.stringMatching(/endpoint\.json$/)])
    expect(ENTRY.env!.ELECTRON_RUN_AS_NODE).toBe('1')
  })

  it('reports a client that is not installed and creates nothing for it', async () => {
    const report = await sync(true)
    expect(report.results.every((r) => r.status === 'not installed')).toBe(true)
    expect(existsSync(path.join(home, '.cursor'))).toBe(false)
    expect(existsSync(path.join(home, 'AppData'))).toBe(false)
  })

  it('a second run leaves the files alone; a moved app refreshes only LienCAM\'s entry', async () => {
    installAll()
    await sync(true)
    const after = snapshot(home)
    expect((await sync(true)).results.every((r) => r.status === 'up to date')).toBe(true)
    expect(snapshot(home)).toEqual(after)
    const report = await sync(true, MOVED)
    expect(report.results.every((r) => r.status === 'refreshed')).toBe(true)
    expect(json('claude-code').mcpServers.liencam.command).toBe(MOVED.command)
    expect(json('claude-code').mcpServers.github).toEqual({ command: 'gh-mcp' })
    expect(read('codex')).toContain('D:\\\\Apps\\\\LienCAM\\\\LienCAM.exe')
    expect(read('codex').match(/\[mcp_servers\.liencam\]/g)).toHaveLength(1)
  })

  it('never touches an entry the user edited, on refresh or on OFF, and says so', async () => {
    installAll()
    await sync(true)
    const cursor = json('cursor')
    cursor.mcpServers.liencam.args.push('--verbose')
    writeFileSync(file('cursor'), JSON.stringify(cursor, null, 2))
    writeFileSync(file('codex'), read('codex').replace('env = {', 'startup_timeout_sec = 30\nenv = {'))
    const editedCursor = read('cursor')
    const editedCodex = read('codex')
    const refresh = await sync(true, MOVED)
    expect(statusOf(refresh.results, 'cursor')).toMatchObject({ status: 'skipped', detail: expect.stringMatching(/you edited/) })
    expect(statusOf(refresh.results, 'codex').status).toBe('skipped')
    expect(statusOf(refresh.results, 'claude-code').status).toBe('refreshed')
    expect(read('cursor')).toBe(editedCursor)
    expect(read('codex')).toBe(editedCodex)
    const off = await sync(false, MOVED)
    expect(statusOf(off.results, 'cursor')).toMatchObject({ status: 'skipped', detail: expect.stringMatching(/you edited/) })
    expect(read('cursor')).toBe(editedCursor)
    expect(read('codex')).toBe(editedCodex)
  })

  it('leaves a hand-made "liencam" entry LienCAM did not write alone', async () => {
    installAll()
    const mine = { mcpServers: { liencam: { command: 'my-own-liencam' } } }
    writeFileSync(file('claude-desktop'), JSON.stringify(mine))
    const report = await sync(true)
    expect(statusOf(report.results, 'claude-desktop')).toMatchObject({ status: 'skipped', detail: expect.stringMatching(/did not write/) })
    expect(read('claude-desktop')).toBe(JSON.stringify(mine))
    await sync(false)
    expect(read('claude-desktop')).toBe(JSON.stringify(mine))
  })

  it('a file that does not parse is left exactly as found and reported in words', async () => {
    installAll()
    const broken = '{\n  // VS Code allows comments here\n  "servers": {}\n}\n'
    writeFileSync(file('vscode'), broken)
    const report = await sync(true)
    expect(statusOf(report.results, 'vscode')).toMatchObject({ status: 'failed', detail: expect.stringMatching(/does not parse.*left it exactly as found/) })
    expect(read('vscode')).toBe(broken)
    expect(statusOf(report.results, 'cursor').status).toBe('added')
  })

  it('OFF removes only LienCAM\'s untouched entries and keeps every other entry and file', async () => {
    installAll()
    const originalCodex = read('codex')
    await sync(true)
    const report = await sync(false)
    expect(report.results.every((r) => r.status === 'removed')).toBe(true)
    expect(json('claude-code')).toEqual({ numStartups: 4, mcpServers: { github: { command: 'gh-mcp' } } })
    expect(json('vscode')).toEqual({ servers: {} })
    expect(json('claude-desktop')).toEqual({ mcpServers: {} })
    expect(read('codex')).toBe(originalCodex)
    // Nothing recorded any more: a second OFF writes nothing.
    const before = snapshot(root)
    expect((await sync(false)).results.every((r) => r.status === 'nothing to remove')).toBe(true)
    expect(snapshot(root)).toEqual(before)
  })

  it('keeps a copy of each original the first time, and writes through a temp file', async () => {
    installAll()
    const originalCode = read('claude-code')
    await sync(true)
    await sync(true, MOVED)
    const backups = path.join(lienData, 'mcp', 'backups')
    expect(readFileSync(path.join(backups, 'claude-code-.claude.json'), 'utf8')).toBe(originalCode)
    // Files LienCAM created (no original) have no backup; no temp files are left behind.
    expect(existsSync(path.join(backups, 'cursor-mcp.json'))).toBe(false)
    expect(Object.keys(snapshot(root)).filter((p) => p.endsWith('.tmp'))).toEqual([])
  })

  it('automated runs write to no client settings at all', async () => {
    installAll()
    const before = snapshot(root)
    for (const enabled of [true, false]) {
      const report = await sync(enabled, ENTRY, true)
      expect(report.automated).toBe(true)
      expect(report.results.every((r) => r.status === 'skipped' && /automated run/.test(r.detail))).toBe(true)
    }
    expect(snapshot(root)).toEqual(before)
  })

  it('knows an automated run when it sees one, and a fake client root lifts it', () => {
    const plain = { env: {}, argv: ['LienCAM.exe'] }
    expect(reg.isAutomatedRun(plain)).toBe(false)
    expect(reg.isAutomatedRun({ env: { CI: 'true' }, argv: [] })).toBe(true)
    expect(reg.isAutomatedRun({ env: { VITEST: 'true' }, argv: [] })).toBe(true)
    expect(reg.isAutomatedRun({ env: { LIENCAM_USER_DATA_DIR: '/tmp/x' }, argv: [] })).toBe(true)
    expect(reg.isAutomatedRun({ env: {}, argv: ['electron', '--remote-debugging-port=0'] })).toBe(true)
    expect(reg.isAutomatedRun({ env: {}, argv: ['electron', '--inspect=0'] })).toBe(true)
    // This very test run is automated.
    expect(reg.registrationEnvironment({ env: process.env, argv: process.argv, platform: 'win32', home: os.homedir() }).automated).toBe(true)
    const fake = reg.registrationEnvironment({ env: { CI: '1', LIENCAM_MCP_CLIENT_ROOT: home }, argv: [], platform: 'win32', home: os.homedir() })
    expect(fake).toMatchObject({ automated: false, home })
  })

  it('says plainly where an entry could not stay valid or a client has no build', async () => {
    expect(reg.launcherEntry({ execPath: '/tmp/.mount_x/liencam', script: 's', endpointFile: 'e', appImage: '/home/e/LienCAM.AppImage' }).unsupported).toMatch(/AppImage/)
    expect(reg.launcherEntry({ execPath: 'x', script: 's', endpointFile: 'e', portableFile: 'C:\\LienCAM.exe' }).unsupported).toMatch(/portable/)
    const linux = reg.clientTargets({ platform: 'linux', env: {}, home })
    expect(linux.find((t) => t.id === 'claude-desktop')!.unsupported).toMatch(/no Linux/)
    expect(linux.find((t) => t.id === 'vscode')!.file).toBe(path.join(home, '.config', 'Code', 'User', 'mcp.json'))
    const mac = reg.clientTargets({ platform: 'darwin', env: {}, home })
    expect(mac.find((t) => t.id === 'claude-desktop')!.file).toBe(path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json'))
    targets = linux
    installAll()
    const report = await sync(true)
    expect(statusOf(report.results, 'claude-desktop').status).toBe('not supported')
  })
})
