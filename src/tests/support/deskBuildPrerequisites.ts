import { spawnSync } from 'node:child_process'

/** Probe external inputs without building or changing the canonical desk output. */
export function deskBuildSkipReason(buildScript: string): string | null {
  if (process.platform !== 'win32') return 'needs Windows native desk build'
  const result = spawnSync('powershell.exe', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', buildScript, '-CheckPrerequisites',
  ], { encoding: 'utf8', timeout: 30_000, windowsHide: true })
  if (result.error) throw result.error
  if (result.status === 0) return null
  const reason = result.stdout.trim()
  if (result.status === 2 && reason.startsWith('needs native desk prerequisites: ')) {
    console.warn(reason)
    return reason
  }
  throw new Error(`Desk prerequisite probe failed (${result.status}): ${result.stderr || reason}`)
}
