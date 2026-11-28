// @vitest-environment node
/**
 * P4-85 regression: SimUC100 homing state must remain observable to Bridge.cs
 * WaitHome even when timeScale compresses a 5 mm seek below a single Windows
 * timer tick (~15.6 ms), while preserving real Machine.cs homing phases and
 * stamped readback.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const CSC = join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
const BRIDGE = resolve('pendant/uccnc-bridge')
const KIT = resolve('src/tests/fixtures/NATIVE-PROBE-REHEARSAL')
const OUT = join(tmpdir(), 'liencam-p485-kit')
const ROOT = join(OUT, 'uccnc')
const EXE = join(OUT, 'liencam-bridge-sim.exe')
const canBuild = process.platform === 'win32' && existsSync(CSC)

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

async function freePort(): Promise<number> {
  return await new Promise((resolvePort, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') { server.close(); reject(new Error('no loopback port')); return }
      server.close(() => resolvePort(address.port))
    })
  })
}

async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return
  child.kill()
  await Promise.race([new Promise((done) => child.once('exit', done)), wait(3_000)])
  if (child.exitCode === null) child.kill('SIGKILL')
}

interface Reply { ok: boolean; v?: unknown; error?: string }

describe('P4-85 SimUC100 homing visibility under accelerated timeScale', () => {
  it.skipIf(!canBuild)('completes real Z/X/Y homing and stamps readback when seek duration is shorter than a Windows timer tick', async () => {
    mkdirSync(join(ROOT, 'API', 'DLL'), { recursive: true })
    mkdirSync(join(ROOT, 'Profiles'), { recursive: true })
    execFileSync(CSC, [
      '/nologo', '/unsafe', '/platform:x64', '/target:exe', '/main:LienCAM.Bridge', `/out:${EXE}`,
      ...['Bridge.cs', 'Machine.cs', 'Json.cs', 'Vfd.cs'].map((f) => join(BRIDGE, f)),
      join(KIT, 'SimUC100.cs'), join(KIT, 'SimUC100Api.cs'),
    ], { encoding: 'utf8', timeout: 120_000 })
    rmSync(join(OUT, 'boards'), { recursive: true, force: true })
    cpSync(join(BRIDGE, 'boards'), join(OUT, 'boards'), { recursive: true })
    writeFileSync(join(ROOT, 'API', 'DLL', 'UC100.dll'), '')
    writeFileSync(join(ROOT, 'ftd2xx64.dll'), '')
    copyFileSync(resolve('docs/machine/profiles/LienCNCV2.pro'), join(ROOT, 'Profiles', 'LienCNCV2.pro'))
    writeFileSync(join(OUT, 'liencam-bridge.config.json'), JSON.stringify({ installRoot: ROOT, profile: 'LienCNCV2.pro', board: -19 }), 'utf8')
    rmSync(join(OUT, 'liencam-bridge.definition.json'), { force: true })
    const logPath = join(OUT, 'liencam-bridge.log')
    rmSync(logPath, { force: true })

    // 5 mm seek at 1500 mm/min (25 mm/s) with timeScale 25 takes 8 ms wall time,
    // strictly inside Windows' 15.6 ms timer tick and Bridge's 10 ms poll loop.
    const board = JSON.parse(readFileSync(join(KIT, 'sim-board.example.json'), 'utf8')) as Record<string, unknown>
    writeFileSync(join(OUT, 'sim-board.json'), `${JSON.stringify({ ...board, timeScale: 25 })}\n`, 'utf8')

    const port = await freePort()
    const child = spawn(EXE, ['--board', '-19', '--port', String(port)], { cwd: OUT, stdio: 'ignore', windowsHide: true })
    let ws: WebSocket | null = null
    try {
      const listenDeadline = Date.now() + 30_000
      while (Date.now() < listenDeadline) {
        if (existsSync(logPath) && readFileSync(logPath, 'utf8').includes(`listening on ws://127.0.0.1:${port}/`)) break
        await wait(50)
      }
      expect(existsSync(logPath) && readFileSync(logPath, 'utf8').includes(`listening on ws://127.0.0.1:${port}/`)).toBe(true)

      ws = new WebSocket(`ws://127.0.0.1:${port}/`)
      await new Promise((done, fail) => { ws!.onopen = done; ws!.onerror = fail })
      const replies = new Map<number, Reply>()
      const consoleLines: string[] = []
      type BridgeStatus = { machinePos?: { x: number; y: number; z: number }; homed?: Record<string, boolean> }
      const statusRef: { current: BridgeStatus | null } = { current: null }
      ws.onmessage = (event) => {
        const msg = JSON.parse(String(event.data)) as { t: string; seq?: number; v?: unknown } & Reply
        if (msg.t === 'reply' && typeof msg.seq === 'number') replies.set(msg.seq, msg)
        else if (msg.t === 'console') consoleLines.push(String((msg.v as { text?: string })?.text ?? ''))
        else if (msg.t === 'status') statusRef.current = msg.v as BridgeStatus
      }
      let seq = 0
      const call = async (m: string, a: Record<string, unknown>, timeoutMs = 30_000): Promise<Reply> => {
        const s = ++seq
        ws!.send(JSON.stringify({ t: 'call', seq: s, m, a }))
        const deadline = Date.now() + timeoutMs
        while (Date.now() < deadline) {
          const r = replies.get(s)
          if (r) return r
          await wait(10)
        }
        return { ok: false, error: 'timeout' }
      }

      const profile = JSON.parse(readFileSync(resolve('docs/machine/profiles/LienCNCV2.machine.json'), 'utf8'))
      const apply = await call('applyMachineDefinition', { definition: profile.controllerDefinition, provenance: {} }, 60_000)
      expect(apply.ok, JSON.stringify(apply)).toBe(true)

      const home = await call('homeAxes', { axes: ['Z', 'X', 'Y'] }, 30_000)
      expect(home.ok, `homeAxes failed: ${JSON.stringify(home)}`).toBe(true)
      expect(consoleLines.some((l) => l.includes('Z homed - position set to 128.9'))).toBe(true)
      expect(consoleLines.some((l) => l.includes('X homed - position set to 738'))).toBe(true)
      expect(consoleLines.some((l) => l.includes('Y homed - position set to 724.5'))).toBe(true)

      const settleDeadline = Date.now() + 5_000
      while (Date.now() < settleDeadline && (!statusRef.current?.homed?.Y || !statusRef.current?.homed?.X || !statusRef.current?.homed?.Z)) {
        await wait(25)
      }
      expect(statusRef.current?.homed).toMatchObject({ X: true, Y: true, Z: true })
      expect(statusRef.current?.machinePos?.z).toBeCloseTo(128.9, 2)
      expect(statusRef.current?.machinePos?.x).toBeCloseTo(738, 2)
      expect(statusRef.current?.machinePos?.y).toBeCloseTo(724.5, 2)
    } finally {
      ws?.close()
      await stop(child)
    }
  }, 180_000)
})
