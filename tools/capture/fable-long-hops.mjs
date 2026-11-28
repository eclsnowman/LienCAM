import { runEvidencePath } from '../lib/evidence-paths.mjs'
// FABLE long-hop evidence: ONE long transit on the tray, drawn by the app's own viewport two ways.
//   (a) OLD  polygon planner path: fed moves through the cut slot
//   (b) NEW  bitmap stack path: lift, rapid over the wall, drop
// The move lists were computed headless by the real engine (H:/dev/LienCAM-archive/wt-evidence-2026-11/fable-tray). Here they are placed
// into an adaptive_3d operation's `toolpathMoves` (status 'ready') through the app's store, and the app's
// own viewport draws them. Excerpts around the hop are injected (not all 330k moves) so the transit reads.
// Run from the worktree root:  node tools/capture/fable-long-hops.mjs
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { chromium } from 'playwright'
import { withViteCaptureServer, dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const A_FILE = process.env.FH_A || 'H:/dev/LienCAM-archive/wt-evidence-2026-11/fable-tray/moves-H-polygon.json'
const B_FILE = process.env.FH_B || 'H:/dev/LienCAM-archive/wt-evidence-2026-11/fable-tray/moves-Z-stack25.json'
const OUT = runEvidencePath(path.resolve('.test-scratch/src/tests/evidence/FABLE-LONG-HOPS'))
fs.mkdirSync(runEvidencePath(OUT), { recursive: true })
const A = JSON.parse(fs.readFileSync(A_FILE, 'utf8'))
const B = JSON.parse(fs.readFileSync(B_FILE, 'utf8'))

// ---- the chosen hop (see numbers.json "selection") ----
// B: moves 29204..29206 (lift 17.19 -> 20.30 at (83.5,-51.2), rapid to (14.5,59.5), drop to 17.19).
// A: moves 71727..71744 (fed through the slot from (85.1,-53.0) to (15.0,62.3), same z 17.19).
const B_HOP = [29204, 29206]
const A_TRANSIT = [71727, 71744]
const A_WIN = [71690, 71760], B_WIN = [29180, 29230]

const d3 = (p, q) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z)
function moveLen(prev, m) {
  if ((m.type === 'arc_cw' || m.type === 'arc_ccw') && Number.isFinite(m.cx)) {
    const r1 = Math.hypot(prev.x - m.cx, prev.y - m.cy), r2 = Math.hypot(m.x - m.cx, m.y - m.cy)
    const a1 = Math.atan2(prev.y - m.cy, prev.x - m.cx), a2 = Math.atan2(m.y - m.cy, m.x - m.cx)
    let da = a2 - a1
    if (m.type === 'arc_ccw') { while (da <= 0) da += 2 * Math.PI } else { while (da >= 0) da -= 2 * Math.PI }
    if (Math.abs(da) > Math.PI * 1.999) da = 0
    const flat = Math.abs(da) * (r1 + r2) / 2
    return Math.hypot(flat, m.z - prev.z)
  }
  return d3(prev, m)
}
function describe(M, lo, hi) {
  const rows = []
  let fedMm = 0, rapidMm = 0, fedS = 0, rapidS = 0
  for (let i = lo; i <= hi; i++) {
    const len = moveLen(M[i - 1], M[i])
    const rapid = M[i].type === 'rapid'
    const feed = M[i].feed || 1200
    const s = rapid ? len / 5000 * 60 : len / feed * 60
    if (rapid) { rapidMm += len; rapidS += s } else { fedMm += len; fedS += s }
    rows.push({ index: i, type: M[i].type, role: M[i].role, from: [M[i - 1].x, M[i - 1].y, M[i - 1].z].map(v => +v.toFixed(2)),
      to: [M[i].x, M[i].y, M[i].z].map(v => +v.toFixed(2)), lenMm: +len.toFixed(2), feed: rapid ? 5000 : feed, seconds: +s.toFixed(3),
      liftReason: M[i].liftReason })
  }
  return { fedMm: +fedMm.toFixed(2), rapidMm: +rapidMm.toFixed(2), fedSeconds: +fedS.toFixed(2), rapidSeconds: +rapidS.toFixed(2),
    totalSeconds: +(fedS + rapidS).toFixed(2), moves: rows }
}
const aT = describe(A, ...A_TRANSIT), bT = describe(B, ...B_HOP)
const bLift = B[B_HOP[0]].z - B[B_HOP[0] - 1].z
const numbers = {
  selection: {
    why: 'Longest same-area hop where the OLD path runs between the same two places at the same depth (z 17.19). Candidate hops from the card (z 1.0 / z 13.0) end at a different depth or the OLD path there is a cutting raster, not a crawl.',
    bHopIndex: B_HOP, aTransitIndex: A_TRANSIT, depthZ: 17.19,
    bFrom: [B[B_HOP[0] - 1].x, B[B_HOP[0] - 1].y, B[B_HOP[0] - 1].z], bTo: [B[B_HOP[1]].x, B[B_HOP[1]].y, B[B_HOP[1]].z],
    aFrom: [A[A_TRANSIT[0] - 1].x, A[A_TRANSIT[0] - 1].y, A[A_TRANSIT[0] - 1].z], aTo: [A[A_TRANSIT[1]].x, A[A_TRANSIT[1]].y, A[A_TRANSIT[1]].z],
    chordXyMm: +Math.hypot(B[B_HOP[0] - 1].x - B[B_HOP[1]].x, B[B_HOP[0] - 1].y - B[B_HOP[1]].y).toFixed(1),
    liftMm: +bLift.toFixed(2),
    note: 'OLD path moves in this transit carry role "cut" (the polygon planner has no link role here). Engagement is not in the move list.',
  },
  oldPath: aT, newPath: bT,
}

const ROLES = ['cut', 'rapid', 'helix', 'ramp', 'plunge', 'link', 'stepover', 'fast_traverse', 'wall_follow', 'finish', 'lead_in', 'lead_out', 'loop_back']

async function main() {
  const annotations = {}
  await withViteCaptureServer({ port: 5197, repoRoot: process.cwd(), timeoutMs: 300000, watch: false }, async ({ baseUrl }) => {
    const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS })
    try {
      const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
      const errors = []
      page.on('pageerror', e => { errors.push(e.message); console.error('PAGE', e.message) })
      await page.addInitScript(() => { window.__benchModule = p => import(p) })
      await page.goto(`${baseUrl}?newui=1`, { waitUntil: 'domcontentloaded', timeout: 180000 })
      await page.waitForFunction(() => !!window.__camStore, null, { timeout: 180000 })
      await dismissMachineModal(page)
      const home = page.getByTestId('ui2-start-window')
      if (await home.isVisible().catch(() => false)) await home.getByRole('button', { name: 'Close', exact: true }).click()
      // Project: LienCNC V2 machine, 6 mm flat tool, Tray.step, one adaptive_3d op (the bench's own recipe).
      const info = await page.evaluate(async ({ partUrl }) => {
        const store = window.__camStore
        store.getState().newProject()
        store.getState().setMachineChoiceRequired(false)
        const tools = [{ id: 'bench-flat_end_mill', name: 'Benchmark 6 mm flat_end_mill', type: 'flat_end_mill', diameter: 6,
          fluteLength: 30, shankDiameter: 6, overallLength: 70, numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
          feedsAndSpeeds: { default: { rpm: 12000, feedRate: 800, plungeRate: 200, depthOfCut: 2, stepover: 2.4 } } }]
        store.setState({ toolLibrary: tools })
        const machine = (await window.__benchModule('/src/lib/machine/liencncSeed.ts')).createLienCncMachine()
        store.getState().setProjectMachine(machine)
        const { importGeometryFile } = await window.__benchModule('/src/lib/import/importGeometryFile.ts')
        const stockChoice = setInterval(() => {
          const st = window.__camStore.getState()
          if (st.importStockChoice) st.resolveImportStockChoice({ kind: 'auto' })
        }, 50)
        const response = await fetch(partUrl)
        if (!response.ok) throw new Error('part fetch ' + response.status)
        try { await importGeometryFile(new File([await response.arrayBuffer()], 'Tray.step'), store.getState()) } finally { clearInterval(stockChoice) }
        const geo = store.getState().project.geometry.find(g => g.loaded && !g.workholding && ['mesh', 'model', 'brep'].includes(g.type))
        if (!geo) throw new Error('no part row')
        const { newSetupAroundParts } = await window.__benchModule('/src/ui2/setup/setupWorkflow.ts')
        const setupId = newSetupAroundParts([{ partId: geo.id, partKind: 'geometry' }])
        const api = await window.__benchModule('/src/store/slices/toolpaths.ts')
        await api.loadSourceChains(geo.id, 'adaptive_3d')
        const creation = await window.__benchModule('/src/ui2/operation-card/createTarget.ts')
        creation.requestOperationCreate('adaptive_3d')
        let draft = creation.useOperationCreateTarget.getState().draft
        draft = api.editDraftValue(draft, 'toolId', tools[0].id)
        const { op } = api.buildOperationFromDraft(setupId, draft, '00000000-0000-4000-8000-000000000006')
        creation.cancelOperationCreate()
        const s = store.getState()
        store.setState({ project: { ...s.project, setups: s.project.setups.map(x => x.id === setupId ? { ...x, operations: [op] } : x) } })
        window.__fh = { setupId, opId: op.id }
        store.getState().setActiveSetup(setupId)
        store.getState().setActiveOperation(op.id)
        return { machine: store.getState().project.machine?.name, setupId, opId: op.id, geo: geo.type }
      }, { partUrl: '/examples/12-tray/Tray.step' })
      console.log('project', info)
      annotations.machine = info.machine
      await page.getByTestId('ui2-tab-toolpath').click()
      await page.waitForTimeout(1500)
      await page.getByTestId('sim-mode-toolpaths').click().catch(() => {})
      // Close the operation card (its panel numbers are not the engine run's and it covers the view); the op stays active.
      await page.getByRole('button', { name: 'Close', exact: true }).first().click().catch(() => {})
      await page.waitForTimeout(500)
      // every move-type toggle on
      await page.evaluate(() => {
        const s = window.__camStore
        for (const r of [...s.getState().viewer.hiddenToolpathRoles]) s.getState().toggleToolpathRole(r)
      })

      const inject = (moves) => page.evaluate(({ moves, ids }) => {
        const store = window.__camStore
        const s = store.getState()
        store.setState({ project: { ...s.project, setups: s.project.setups.map(x => x.id !== ids.setupId ? x : {
          ...x, operations: x.operations.map(o => o.id !== ids.opId ? o : { ...o, status: 'ready', toolpathMoves: moves, errorMessage: undefined }) }) } })
        store.getState().setActiveOperation(ids.opId)
      }, { moves, ids: { setupId: info.setupId, opId: info.opId } })

      // camera points: both ends of the hop for both paths, with margin; same camera for both pictures
      const pts = (extraZ) => {
        const xs = [85.1, 83.5, 15.0, 14.5], ys = [-53, -51.2, 62.3, 59.5]
        const mx = Math.min(...xs) - 25, Mx = Math.max(...xs) + 25, my = Math.min(...ys) - 12, My = Math.max(...ys) + 25
        const zs = extraZ
        const out = []
        for (const z of zs) for (const x of [mx, Mx]) for (const y of [my, My]) out.push({ x, y, z })
        return out
      }
      const frame = (view) => page.evaluate(({ view, points }) => {
        const vp = window.__cncViewport
        vp.setCameraView(view)
        const ok = vp.fitProgramPointsPreservingView(points)
        return ok
      }, { view, points: view === 'top' ? pts([17.19, 20.3]) : pts([14, 21]) })
      const toScreen = (points) => page.evaluate((points) => {
        const vp = window.__cncViewport
        vp.toolpathGroup.updateWorldMatrix(true, false)
        const rect = document.querySelector('canvas').getBoundingClientRect()
        return points.map(p => vp.worldPointToScreen(vp.toolpathGroup.localToWorld(new (vp.camera.position.constructor)(p.x, p.y, p.z))))
      }, points)

      const settle = async () => { await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))); await page.waitForTimeout(1200) }
      for (const [tag, M, win] of [['a-old', A, A_WIN], ['b-new', B, B_WIN]]) {
        await inject(M.slice(win[0], win[1] + 1))
        await page.waitForTimeout(800)
        for (const view of ['zoom', 'iso']) {
          await frame(view === 'zoom' ? 'top' : 'iso')
          await settle()
          await page.screenshot({ path: runEvidencePath(path.join(OUT, `${tag}-${view}.png`)) })
        }
        // annotation anchor points (screen px) for the zoom camera
        await frame('top'); await settle()
        const idxs = tag === 'a-old' ? [] : []
        const pointsA = []
        if (tag === 'a-old') {
          for (let i = A_TRANSIT[0]; i <= A_TRANSIT[1]; i++) {
            const len = moveLen(A[i - 1], A[i])
            if (len >= 5) pointsA.push({ i, x: (A[i - 1].x + A[i].x) / 2, y: (A[i - 1].y + A[i].y) / 2, z: A[i].z, len })
          }
        } else {
          const p0 = B[B_HOP[0] - 1], p1 = B[B_HOP[0]], p2 = B[B_HOP[0] + 1], p3 = B[B_HOP[1]]
          pointsA.push({ i: B_HOP[0], x: p0.x, y: p0.y, z: (p0.z + p1.z) / 2 }, { i: B_HOP[0] + 1, x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2, z: p2.z },
            { i: B_HOP[1], x: p3.x, y: p3.y, z: (p2.z + p3.z) / 2 })
        }
        const sc = await toScreen(pointsA)
        // the whole transit as a screen polyline (arcs as chords), for the emphasis stroke on the annotated copy
        const line = tag === 'a-old' ? A.slice(A_TRANSIT[0] - 1, A_TRANSIT[1] + 1) : B.slice(B_HOP[0] - 1, B_HOP[1] + 1)
        const lsc = await toScreen(line)
        annotations[tag] = pointsA.map((p, k) => ({ ...p, sx: sc[k].x, sy: sc[k].y }))
        annotations[tag + '-line'] = line.map((m, k) => ({ type: m.type, sx: lsc[k].x, sy: lsc[k].y }))
      }
      if (errors.length) throw new Error('page errors: ' + errors.join(' | '))
    } finally { await browser.close() }
  })

  // ---- annotated copies (node + sharp) ----
  const legends = {
    'a-old': `(a) OLD: 1-3 fed at 1200 mm/min through the cut slot (${A_TRANSIT[1] - A_TRANSIT[0] + 1} moves, corner arcs unnumbered), ${aT.fedMm.toFixed(0)} mm = ${aT.fedSeconds.toFixed(1)} s`,
    'b-new': `(b) NEW: 1 lift ${bLift.toFixed(1)} mm, 2 rapid ${bT.moves[1].lenMm.toFixed(0)} mm over the wall, 3 drop; ${bT.totalSeconds.toFixed(1)} s`,
  }
  for (const tag of ['a-old', 'b-new']) {
    const src = path.join(OUT, `${tag}-zoom.png`)
    const W = 1680, H = 979
    const marks = annotations[tag].map((a, k) => `<g><circle cx="${a.sx}" cy="${a.sy}" r="15" fill="#ffd400" stroke="#000" stroke-width="2"/>
      <text x="${a.sx}" y="${a.sy + 6}" font-family="Arial" font-size="19" font-weight="bold" text-anchor="middle" fill="#000">${k + 1}</text></g>`).join('')
    const ln = annotations[tag + '-line']
    let strokes = ''
    for (let k = 1; k < ln.length; k++) {
      const rapid = ln[k].type === 'rapid'
      strokes += `<line x1="${ln[k - 1].sx}" y1="${ln[k - 1].sy}" x2="${ln[k].sx}" y2="${ln[k].sy}" stroke="${rapid ? '#ff2a2a' : '#ff00ff'}" stroke-width="${rapid ? 4 : 5}" stroke-opacity="0.55" ${rapid ? 'stroke-dasharray="14 8"' : ''}/>`
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${strokes}${marks}
      <rect x="0" y="${H - 44}" width="${W}" height="44" fill="#000" fill-opacity="0.85"/>
      <text x="16" y="${H - 15}" font-family="Arial" font-size="22" fill="#fff">${legends[tag].replace(/&/g, '&amp;').replace(/</g, '&lt;')}</text></svg>`
    await sharp(src).composite([{ input: Buffer.from(svg), top: 0, left: 0 }]).toFile(runEvidencePath(path.join(OUT, `${tag}-zoom-annotated.png`)))
  }
  numbers.annotationAnchorsScreenPx = annotations
  numbers.legends = legends
  numbers.injection = {
    api: "window.__camStore.setState({project}) replacing the adaptive_3d op with {...op, status:'ready', toolpathMoves: <excerpt>}; op built with buildOperationFromDraft (/src/store/slices/toolpaths.ts) as in tools/bench/toolpath-timing.mjs",
    excerpts: { a: A_WIN, b: B_WIN }, moveShapeConverted: false,
  }
  fs.writeFileSync(runEvidencePath(path.join(OUT, 'numbers.json')), JSON.stringify(numbers, null, 2) + '\n')
  console.log(JSON.stringify({ a: { fed: aT.fedMm, s: aT.totalSeconds }, b: { rapid: bT.rapidMm, s: bT.totalSeconds, lift: bLift } }))
}
await main()
