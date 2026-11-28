import { spawnSync } from 'node:child_process'

// These suites exercise the native mod SDK, including its own test runner.
// A CLI without that SDK cannot validate the fleet's session lifecycle hooks.
export const claudeCommand = process.platform === 'win32' ? 'claude.exe' : 'claude'
const help = spawnSync(claudeCommand, ['plugin', '--help'], {
  encoding: 'utf8', timeout: 15_000, windowsHide: true,
})
const missing = (help.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT'
if (!missing && (help.error || help.status !== 0)) {
  throw new Error(`Cannot probe native plugin SDK: ${help.error?.message ?? help.stderr}`)
}
export const nativePluginTestsAvailable = !missing && /^\s+test(?:\s|$)/m.test(help.stdout)
export const nativePluginSkipReason = missing
  ? 'host has no Claude CLI; requires the native plugin test/mod SDK'
  : 'host CLI lacks plugin test and the native mod SDK; fleet session.end requires that SDK'
