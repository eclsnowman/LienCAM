import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { connect } from 'node:net'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const bound = (host, port) => new Promise(resolve => {
  const socket = connect({ host, port })
  const finish = value => { socket.destroy(); resolve(value) }
  socket.once('connect', () => finish(true))
  socket.once('error', () => finish(false))
  socket.setTimeout(1_000, () => finish(true))
})

// Upgrade recovery for detached servers left by the pre-IPC harness on Spark.
// Match its exact launch signature before touching its process group. A server
// in another checkout is reclaimable only after its parent has died (PPID 1).
function stopLegacyServer(root, port) {
  if (process.platform !== 'linux') return false
  let listeners
  try { listeners = execFileSync('ss', ['-ltnp', `sport = :${port}`], { encoding: 'utf8' }) }
  catch { return false }
  for (const match of listeners.matchAll(/pid=(\d+)/g)) {
    const pid = Number(match[1])
    try {
      const args = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0')
      const parent = Number(readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ')[1])
      if (realpathSync(`/proc/${pid}/cwd`) !== realpathSync(root) && parent !== 1) continue
      if (!args.includes('--eval') || !args.some(arg =>
        arg.includes('CAPTURE_DEPENDENCIES_SETTLED') && arg.includes('createServer') &&
        arg.includes(`"port":${port},"strictPort":true`))) continue
      process.kill(-pid, 'SIGTERM')
      return true
    } catch { /* exited while inspecting it */ }
  }
  return false
}

export async function freeCapturePort({ root, host, port, baseUrl }) {
  if (!await bound(host, port)) return
  const controlUrl = new URL('/__liencam_capture_server', baseUrl)
  let owned = false
  try {
    const response = await fetch(controlUrl, { signal: AbortSignal.timeout(1_000) })
    const identity = await response.json()
    owned = identity.kind === 'liencam-capture-server' && identity.root === root
  } catch { /* a legacy capture or an unrelated listener */ }
  if (owned) {
    await fetch(controlUrl, { method: 'DELETE', signal: AbortSignal.timeout(5_000) })
  } else if (!stopLegacyServer(root, port)) {
    throw new Error(`CAPTURE SERVER HARD-FAIL: dedicated port ${port} is occupied by a server not owned by this checkout`)
  }
  const deadline = Date.now() + 10_000
  while (await bound(host, port)) {
    if (Date.now() > deadline) throw new Error(`CAPTURE SERVER HARD-FAIL: owned server did not release dedicated port ${port}`)
    await sleep(50)
  }
  console.log(`[capture] freed owned server on dedicated port ${port}`)
}
