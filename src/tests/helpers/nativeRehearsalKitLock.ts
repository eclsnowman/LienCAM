// One test file at a time in %TEMP%\liencam-native-rehearsal.
//
// That folder is ONE fixed path on purpose (build.ps1, desk-build.ps1: Windows
// Firewall knows a program by its full path), so it is shared by every test
// that builds or runs the rehearsal bridge: WO-2072, WO-2847 round 5 and
// WO-3124. Run in parallel they overwrite each other's liencam-bridge-sim.exe
// and sim-board.json, and csc cannot write an exe another file is running or
// has loaded by reflection. The path stays; the files take turns.
import { closeSync, mkdirSync, openSync, rmSync, statSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const LOCK = join(tmpdir(), 'liencam-native-rehearsal.lock')
// Longer than any holder's own worst case (WO-3124: 9 tests x 150 s plus its
// build), so a live holder is never broken; a crashed run's lock is.
const STALE_MS = 40 * 60_000

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

/** Wait for the kit, take it, and return the release. */
export async function takeNativeRehearsalKit(who: string, waitMs = 15 * 60_000): Promise<() => void> {
  mkdirSync(tmpdir(), { recursive: true })
  const deadline = Date.now() + waitMs
  for (;;) {
    try {
      const fd = openSync(LOCK, 'wx')
      writeSync(fd, `${who} pid ${process.pid} ${new Date().toISOString()}\n`)
      closeSync(fd)
      let released = false
      return () => {
        if (released) return
        released = true
        rmSync(LOCK, { force: true })
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
    try {
      if (Date.now() - statSync(LOCK).mtimeMs > STALE_MS) rmSync(LOCK, { force: true })
    } catch { /* released between the open and the stat */ }
    if (Date.now() > deadline) throw new Error(`${who}: the native rehearsal kit stayed busy (${LOCK})`)
    await pause(250)
  }
}
