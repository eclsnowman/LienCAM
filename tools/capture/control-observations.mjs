// P4-MACHINE-OBS (items 1-3): real-app Control captures of the three reporting fixes, the same
// script on main and on the branch, for the before/after pictures.
// Usage: node tools/capture/control-observations.mjs <outDir> [baseUrl]
//   SIZES=1680x979,1680x1050 (default)  ITEMS=1,2,3 (default)
// The dev server must already run (npx vite --port 5199 --strictPort).
//  1  Simulator. A file that runs in G54 then G55, every move on the table: the console's fit line.
//  2  A UC100 board over the app's bridge socket (Playwright routes the socket to a fake board
//     that answers like the AXBB-E bridge: feed and spindle overrides, no rapid). Feed 50 %,
//     Rapid 50 %: the Overrides panel's Rapid note.
//  3  Simulator with a 100 mm boss under the probe. Boss entered as 50 mm, Top "Use work Z0":
//     the guarded descent lands on the top; the console rows it leaves.
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { chromium } from 'playwright'
import { dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const out = path.resolve(process.argv[2] || 'tools/capture/out/control-observations')
const baseUrl = process.argv[3] || 'http://127.0.0.1:5199/'
const sizes = (process.env.SIZES || '1680x979,1680x1050').split(',').map(s => s.split('x').map(Number))
const items = (process.env.ITEMS || '1,2,3').split(',').map(Number)
fs.mkdirSync(out, { recursive: true })

const TWO_FRAMES = [
  'G21 G90 G54', 'G0 X0 Y0 Z5', 'G1 Z-16 F300', 'G1 X80 F800', 'G0 Z5',
  'G55', 'G0 X0 Y0 Z60', 'G1 Z5 F300', 'G1 X80 F800', 'G0 Z60', 'M30', '',
].join('\n')
const twoFramesFile = path.join(out, 'two-frames-g54-g55.nc')
fs.writeFileSync(twoFramesFile, TWO_FRAMES)

async function closeHome(page) {
  const home = page.getByTestId('ui2-start-window')
  try { await home.waitFor({ state: 'visible', timeout: 10000 }) } catch { return }
  await home.locator('[data-kit-close]').click()
}

async function openControl(page) {
  await page.goto(baseUrl)
  await page.waitForFunction(() => !!window.__camStore, null, { timeout: 180000 })
  await dismissMachineModal(page)
  await closeHome(page)
  await page.evaluate(async () => {
    const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
    useUiPrefs.getState().setUiColorMode('dark')
  })
  await page.getByTestId('ui2-tab-control').click()
  if (await page.getByTestId('control-machine-collapsed-values').count()) await page.getByTestId('control-machine-toggle').click()
}

async function connect(page, kind) {
  await page.getByTestId('control-kind-select').selectOption(kind)
  await page.getByTestId('control-connect').click()
  await page.getByTestId('control-disconnect').waitFor()
  if (/CLEAR/.test(await page.getByTestId('control-estop').innerText())) await page.getByTestId('control-estop').click()
}

async function home(page) {
  await page.getByTestId('control-home').click()
  await page.locator('[data-testid="control-homed-led"].control-led-ok').waitFor({ timeout: 60000 })
}

async function mdi(page, line) {
  const r = await page.evaluate(async (l) => {
    const m = await import('/src/lib/machine/machineSession.ts')
    const res = await m.sendAppCommandAwait(l)
    return res ? { ok: res.ok, message: res.message ?? null } : null
  }, line)
  if (!r?.ok) throw new Error(`${line}: ${JSON.stringify(r)} ${JSON.stringify((await consoleRows(page)).slice(-4))}`)
}

const consoleRows = page => page.evaluate(async () => {
  const { useMachineControl } = await import('/src/store/machineControlStore.ts')
  return useMachineControl.getState().consoleLines.map(l => `${l.severity}: ${l.text}`)
})

async function shoot(page, name, facts) {
  // The console open, so its rows are in the picture.
  await page.evaluate(async () => {
    const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
    useUiPrefs.setState({ machineConsoleCollapsed: false })
  })
  await page.mouse.move(1, 1)
  await page.waitForTimeout(800)
  await page.screenshot({ path: path.join(out, `${name}.png`), animations: 'disabled' })
  facts[name] = { console: (await consoleRows(page)).slice(-6) }
  console.log(name, JSON.stringify(facts[name]))
}

async function item1(page, facts, size) {
  await connect(page, 'simulator')
  await home(page)
  await mdi(page, 'G10 L2 P1 X-300 Y-300 Z-30')
  await mdi(page, 'G10 L2 P2 X-150 Y-300 Z-80')
  await page.evaluate(async () => {
    const { useMachineControl } = await import('/src/store/machineControlStore.ts')
    useMachineControl.getState().clearConsole()
  })
  await page.getByTestId('control-file-input').setInputFiles(twoFramesFile)
  await page.waitForTimeout(2500)
  await shoot(page, `item1-two-frames-${size}`, facts)
}

/** A fake UC100 bridge on the app's own port (8325): hello as the AXBB-E bridge sends it (feed and
 *  spindle overrides, no rapid), a reply to every call, a status push on each queryStatus.
 *  A minimal WebSocket server (text frames only): the bridge socket runs in a Worker, which
 *  Playwright's socket routing does not reach. */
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
    board.status = (state = 'idle') => send({ t: 'status', v: {
      state, subState: null, machinePos: { x: 0, y: 0, z: 0 }, workPos: { x: -10, y: -5, z: -2 },
      feedMmMin: 0, spindleRpm: null, overrides: { feed: board.feed, rapid: null, spindle: 100 },
      executingMoveId: 0, buffer: { moves: null, capacitySeconds: null }, inputs: null, homed: { X: true, Y: true, Z: true }, spindle: null,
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

async function item2(page, facts, size) {
  const board = { feed: 100 }
  const server = await startFakeBridge(board)
  try {
  await page.evaluate(async () => {
    const { createLienCncMachine } = await import('/src/lib/machine/liencncSeed.ts')
    const st = window.__camStore.getState()
    const machine = { ...createLienCncMachine(), controller: 'uccnc' }
    st.setProjectMachine(machine)
    st.setControlSessionMachine(machine)
  })
  const kinds = await page.getByTestId('control-kind-select').locator('option').evaluateAll(o => o.map(x => x.value))
  if (kinds.includes('bridge')) {
    await connect(page, 'bridge')
  } else {
    await page.evaluate(async () => { const m = await import('/src/lib/machine/machineSession.ts'); await m.connectMachine('bridge') })
    await page.getByTestId('control-disconnect').waitFor()
    if (/CLEAR/.test(await page.getByTestId('control-estop').innerText())) await page.getByTestId('control-estop').click()
  }
  // The board reports Feed 50 % (set on its own panel or pendant).
  board.feed = 50
  board.status()
  await page.getByTestId('control-ovr-rapid-50').click()
  await page.waitForTimeout(500)
  facts[`item2-note-${size}`] = await page.getByTestId('control-ovr-rapid-note').innerText().catch(() => null)
  await shoot(page, `item2-rapid-note-${size}`, facts)
  await page.getByTestId('control-ovr-rapid-note').screenshot({ path: path.join(out, `item2-rapid-note-crop-${size}.png`) }).catch(() => {})
  } finally {
    await page.evaluate(async () => { const m = await import('/src/lib/machine/machineSession.ts'); await m.disconnectMachine() }).catch(() => {})
    server.closeAllConnections?.()
    await new Promise(r => server.close(r))
  }
}

async function item3(page, facts, size) {
  await connect(page, 'simulator')
  await home(page)
  // A 100 mm boss, 20 mm tall, on a flat block: boss top at machine Z -60, centre X -200 Y -200.
  await page.evaluate(async () => {
    const m = await import('/src/lib/machine/machineSession.ts')
    m.setSimulatedPart({ origin: { x: -350, y: -350 }, sizeX: 300, sizeY: 300, topZ: -80, height: 10, bowMm: 0, noiseMm: 0,
      bore: null, boss: { cx: -200, cy: -200, diameter: 100, height: 20 } })
  })
  await mdi(page, 'G10 L2 P1 X-200 Y-200 Z-60')
  await mdi(page, 'G90 G53 G0 Z-45')
  await mdi(page, 'G90 G53 G0 X-200 Y-200')
  await page.getByRole('button', { name: 'Probing', exact: true }).first().click()
  await page.getByTestId('control-work-probe-routine-boss').click()
  const cell = page.getByTestId('control-work-probe-nominal-diameter')
  const input = (await cell.evaluate(e => e.tagName)) === 'INPUT' ? cell : cell.locator('input').first()
  await input.fill('50')
  await input.blur()
  await page.getByTestId('control-work-probe-top').selectOption('workZero')
  await page.evaluate(async () => {
    const { useMachineControl } = await import('/src/store/machineControlStore.ts')
    useMachineControl.getState().clearConsole()
  })
  await page.getByTestId('control-probe-run-guided').click()
  await page.waitForFunction(async () => {
    const { useMachineControl } = await import('/src/store/machineControlStore.ts')
    return useMachineControl.getState().consoleLines.some(l => /start closer to the edge/.test(l.text))
  }, null, { timeout: 120000 }).catch(() => {})
  await page.waitForTimeout(3000)
  await shoot(page, `item3-boss-half-size-${size}`, facts)
}

const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS, ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}) })
const facts = {}
try {
  for (const [width, height] of sizes) {
    for (const item of items) {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
      const errors = []
      page.on('pageerror', e => errors.push(e.message))
      await openControl(page)
      const size = `${width}x${height}`
      if (item === 1) await item1(page, facts, size)
      if (item === 2) await item2(page, facts, size)
      if (item === 3) await item3(page, facts, size)
      if (errors.length) facts[`errors-${item}-${size}`] = errors
      await page.close()
    }
  }
} finally {
  await browser.close()
}
fs.writeFileSync(path.join(out, 'facts.json'), JSON.stringify(facts, null, 2) + '\n')
