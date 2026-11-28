// Machine panel chips (owner 2026-11-18): real-app Control captures of the PROBE and X / Y / Z
// chips in five input states, the same script on main and on the branch, for before/after pictures.
// Usage: node tools/capture/machine-chips.mjs <outDir> [baseUrl]
//   SIZES=1680x979 (default). The dev server must already run (npx vite --port 5199 --strictPort).
// The app connects over its own UCCNC bridge route to a fake AXBB-E board on 8325 (the bridge socket
// runs in a Worker, which Playwright's socket routing does not reach). The board pushes status
// frames carrying the probe pin, the probe-cycle flag and the X / Y / Z limit inputs exactly as the
// bridge contract names them; the app reads them through its real session and store.
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { chromium } from 'playwright'
import { dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const out = path.resolve(process.argv[2] || 'tools/capture/out/machine-chips')
const baseUrl = process.argv[3] || 'http://127.0.0.1:5199/'
const sizes = (process.env.SIZES || '1680x979').split(',').map(s => s.split('x').map(Number))
fs.mkdirSync(out, { recursive: true })

const STATES = [
  { name: 'idle', probe: false, probeCycle: false, limits: { x: false, y: false, z: false } },
  { name: 'probing', probe: false, probeCycle: true, limits: { x: false, y: false, z: false } },
  { name: 'probe-triggered', probe: true, probeCycle: true, limits: { x: false, y: false, z: false } },
  { name: 'x-limit', probe: false, probeCycle: false, limits: { x: true, y: false, z: false } },
  { name: 'yz-limits', probe: false, probeCycle: false, limits: { x: false, y: true, z: true } },
]

function startFakeBridge(board) {
  const server = http.createServer()
  server.on('upgrade', (req, sock) => {
    const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
    const send = m => {
      const body = Buffer.from(JSON.stringify(m))
      const head = body.length < 126 ? Buffer.from([0x81, body.length])
        : body.length < 65536 ? Buffer.from([0x81, 126, body.length >> 8, body.length & 255])
          : (() => { const h = Buffer.alloc(10); h[0] = 0x81; h[1] = 127; h.writeBigUInt64BE(BigInt(body.length), 2); return h })()
      sock.write(Buffer.concat([head, body]))
    }
    const offsets = Object.fromEntries(['G54', 'G55', 'G56', 'G57', 'G58', 'G59']
      .map(w => [w, w === 'G54' ? { x: 10, y: 5, z: 2 } : { x: 0, y: 0, z: 0 }]))
    board.status = () => send({ t: 'status', v: {
      state: 'idle', subState: null, machinePos: { x: 0, y: 0, z: 0 }, workPos: { x: -10, y: -5, z: -2 },
      feedMmMin: 0, spindleRpm: 0, overrides: { feed: 100, rapid: null, spindle: 100 },
      executingMoveId: 0, buffer: { moves: null, capacitySeconds: null },
      inputs: { estop: false, hardLimit: false, softLimit: false, probe: board.probe, limits: board.limits, door: false, hold: false },
      probeCycle: board.probeCycle,
      homed: { X: true, Y: true, Z: true }, spindle: null,
    } })
    send({ t: 'hello', v: {
      protocol: 1, bridge: 'capture fake AXBB-E', readOnly: false,
      capabilities: { geometryQueue: true, executingMoveId: true, bufferSeconds: true, gcodeText: false,
        machineProgram: true, perAxisHoming: true, ownsSpindle: false, spindleCommands: false,
        overrides: { feed: true, rapid: false, spindle: true } },
      workOffsets: { current: offsets, profile: offsets },
    } })
    let buf = Buffer.alloc(0)
    sock.on('data', chunk => {
      buf = Buffer.concat([buf, chunk])
      for (;;) {
        if (buf.length < 2) return
        const op = buf[0] & 15
        let len = buf[1] & 127, at = 2
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); at = 4 }
        else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); at = 10 }
        const masked = (buf[1] & 128) !== 0
        const mask = masked ? buf.subarray(at, at + 4) : null
        if (masked) at += 4
        if (buf.length < at + len) return
        const data = Buffer.from(buf.subarray(at, at + len))
        buf = buf.subarray(at + len)
        if (mask) for (let i = 0; i < data.length; i++) data[i] ^= mask[i % 4]
        if (op === 8) { sock.end(); return }
        if (op !== 1) continue
        const m = JSON.parse(data.toString())
        if (m.t !== 'call') continue
        send({ t: 'reply', seq: m.seq, ok: true, v: m.m === 'loadMoves' || m.m === 'resetToIdle' ? { ok: true, reason: null } : true })
        board.status()
      }
    })
    sock.on('error', () => {})
  })
  return new Promise(resolve => server.listen(8325, '127.0.0.1', () => resolve(server)))
}

async function closeHome(page) {
  const home = page.getByTestId('ui2-start-window')
  try { await home.waitFor({ state: 'visible', timeout: 10000 }) } catch { return }
  await home.locator('[data-kit-close]').click()
}

const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS, ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}) })
const facts = {}
const board = { probe: false, probeCycle: false, limits: { x: false, y: false, z: false }, status: () => {} }
const server = await startFakeBridge(board)
try {
  for (const [width, height] of sizes) {
    const size = `${width}x${height}`
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.goto(baseUrl)
    await page.waitForFunction(() => !!window.__camStore, null, { timeout: 180000 })
    await dismissMachineModal(page)
    await closeHome(page)
    await page.evaluate(async () => {
      const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
      useUiPrefs.getState().setUiColorMode('dark')
      const { createLienCncMachine } = await import('/src/lib/machine/liencncSeed.ts')
      const st = window.__camStore.getState()
      const machine = { ...createLienCncMachine(), controller: 'uccnc' }
      st.setProjectMachine(machine)
      st.setControlSessionMachine(machine)
    })
    await page.getByTestId('ui2-tab-control').click()
    if (await page.getByTestId('control-machine-collapsed-values').count()) await page.getByTestId('control-machine-toggle').click()
    const kinds = await page.getByTestId('control-kind-select').locator('option').evaluateAll(o => o.map(x => x.value))
    if (kinds.includes('bridge')) {
      await page.getByTestId('control-kind-select').selectOption('bridge')
      await page.getByTestId('control-connect').click()
    } else {
      await page.evaluate(async () => { const m = await import('/src/lib/machine/machineSession.ts'); await m.connectMachine('bridge') })
    }
    await page.getByTestId('control-disconnect').waitFor()
    if (/CLEAR/.test(await page.getByTestId('control-estop').innerText())) await page.getByTestId('control-estop').click()
    for (const s of STATES) {
      Object.assign(board, { probe: s.probe, probeCycle: s.probeCycle, limits: s.limits })
      board.status()
      await page.mouse.move(1, 1)
      await page.waitForTimeout(700)
      const name = `${s.name}-${size}`
      await page.screenshot({ path: path.join(out, `${name}.png`), animations: 'disabled' })
      const panel = page.locator('.control-machine-status-row').first()
      const box = await panel.boundingBox()
      if (box) {
        await page.screenshot({ path: path.join(out, `crop-${name}.png`), animations: 'disabled',
          clip: { x: Math.max(0, box.x - 8), y: Math.max(0, box.y - 8), width: Math.min(width, box.width + 16), height: box.height + 16 } })
      }
      facts[name] = await page.evaluate(() => {
        const row = document.querySelector('[data-testid="control-pin-leds"]')
        if (!row) return null
        return Array.from(row.children).map(el => {
          const r = el.getBoundingClientRect(), cs = getComputedStyle(el)
          return { text: el.textContent, cls: el.className, w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10, color: cs.color, border: cs.borderTopColor }
        })
      })
    }
    if (errors.length) facts[`errors-${size}`] = errors
    await page.close()
  }
} finally {
  server.closeAllConnections?.()
  await new Promise(r => server.close(r))
  await browser.close()
}
fs.writeFileSync(path.join(out, 'facts.json'), JSON.stringify(facts, null, 2) + '\n')
console.log(`${Object.keys(facts).length} states in ${out}`)
