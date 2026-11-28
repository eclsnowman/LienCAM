// P7-24: the full New Operation editor's chamfer Tip offset row at 1680x979, DPR 1.
// node tools/capture/p7-24-tip-offset.mjs <out-prefix>
import { chromium } from 'playwright'
import { CHROMIUM_CAPTURE_ARGS, closeHomeWindow, dismissMachineModal, withViteCaptureServer, waitForCaptureStore } from './lib/harness.mjs'

const out = process.argv[2]
await withViteCaptureServer({ port: 5493, repoRoot: process.cwd() }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ args: CHROMIUM_CAPTURE_ARGS, ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}) })
  const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
  await page.goto(baseUrl)
  await waitForCaptureStore(page)
  await dismissMachineModal(page)
  await closeHomeWindow(page).catch(() => {})
  await page.evaluate(async () => {
    const d = await import('/src/kernel/parameterDefaults.ts')
    const store = window.__camStore
    const s = store.getState()
    const tool = { id: 'vbit-6', name: '6 mm 90 degree V-bit', type: 'chamfer_mill', diameter: 6, fluteLength: 10, shankDiameter: 6, overallLength: 50, numberOfFlutes: 2, angleFromAxisDeg: 45 }
    const geo = { id: 'part-1', name: 'Plate.dxf', filename: 'Plate.dxf', type: 'curves_2d', format: 'dxf', loaded: true, loopsVersion: 4,
      position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
      boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 40, z: 0 }, size: { x: 40, y: 40, z: 0 }, center: { x: 20, y: 20, z: 0 } },
      loops: [{ id: 'loop-1', closed: true, type: 'contour', area: 1600, points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }, { x: 0, y: 40 }] }] }
    const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [], stock: null, wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 }, xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } } }
    const op = { id: 'ch-1', name: 'Chamfer', type: 'chamfer', enabled: true, status: 'pending', toolId: tool.id, geometrySelections: ['loop-1'],
      heights: { ...d.defaultHeights }, passes: { ...d.defaultPasses }, linking: { ...d.defaultLinking }, params: { ...d.newChamferParams, chamferWidth: 0.5, tipOffset: 0.5, tipOffsetAuto: true, direction: 'climb', overlapMm: 0.5, heightReference: 'geometry_face', planeOffset: 0, geometryId: 'part-1', loopIds: ['loop-1'], entryPolicy: 'authored' } }
    store.setState({ toolLibrary: [...s.toolLibrary, tool], project: { ...s.project, geometry: [...s.project.geometry, geo],
      setups: [{ ...setup, operations: [op] }], activeSetupId: setup.id } })
    const route = await import('/src/ui2/operation-card/route.ts')
    route.openFullEditor(() => store.getState().openEditOperation(setup.id, op.id))
  })
  // open the tab holding Chamfer geometry
  for (const name of ['Passes', 'Cutting']) {
    const tab = page.getByText(name, { exact: true }).first()
    if (await tab.count()) { await tab.click().catch(() => {}); break }
  }
  await page.getByText('Chamfer geometry').first().waitFor({ timeout: 20000 }).catch(async e => { await page.screenshot({ path: out + '-debug.png' }); throw e })
  await page.waitForTimeout(800)
  await page.screenshot({ path: `${out}-1680x979.png` })
  const box = await page.evaluate(() => {
    let el = [...document.querySelectorAll('*')].find(e => e.textContent?.trim() === 'Edit Operation — Setup 1' || e.textContent?.trim().startsWith('Edit Operation —') && e.children.length === 0)
    let r = el.getBoundingClientRect()
    while (el.parentElement && el.getBoundingClientRect().height < 300) el = el.parentElement
    r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }
  })
  await page.screenshot({ path: `${out}-crop.png`, clip: box })
  console.log('ok', out)
  await browser.close()
})
