// Workflow 3 (P0-131, after P0-126 #1863): hover in every pick mode. The owner 11-22: "hover highlighting should work
// period ... it should not intermittently work". Each pick mode is opened on the walk's plate, the pointer rests off
// the target (BEFORE) and then on it (AFTER); the hover must change what the view draws there (a lit edge, a face
// rim, a hole rim, a vertex marker). Both pictures are kept for every mode, lit or not. Points are screen points in
// the walk's fixed 1680x979 view of the walk's plate.
import path from 'node:path'
import sharp from 'sharp'
import { closeMassCard, hover } from '../checks.mjs'

const EDGE_A = [700, 547]       // top front-left edge, middle
const EDGE_B = [1004, 581]      // top front-right edge, middle
const TOP = [620, 500]          // top face, left of the 20 mm hole
const FRONT = [700, 585]        // front-left side face
const RIGHT = [1000, 620]       // front-right side face
const HOLE_RIM = [717, 475]     // near rim of the 20 mm hole
const CORNER = [889, 633]       // front top corner
const AWAY = [1250, 800]        // empty floor
const PART = { left: 470, top: 330, width: 700, height: 400 } // the plate and its rims

export const HOVER_CENSUS = 'hover-census'

/** Pixels in the part's box that differ (sum of RGB > 60) between two screenshots of the same view. */
async function changedPixels(before, after) {
  const read = async (png) => sharp(png).extract(PART).raw().toBuffer({ resolveWithObject: true })
  const [a, b] = await Promise.all([read(before), read(after)])
  let n = 0
  for (let i = 0; i < a.data.length; i += a.info.channels) {
    if (Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]) > 60) n++
  }
  return n
}

async function openModify(page, name) {
  await page.getByTestId('ui2-group-model-modify').getByRole('button').last().click()
  await page.getByRole('menuitem', { name, exact: true }).click()
}

async function leave(page) {
  await page.getByTestId('model-feature-card').getByRole('button', { name: 'Cancel', exact: true }).click({ timeout: 2_000 }).catch(() => {})
  await page.keyboard.press('Escape')
  await page.waitForTimeout(500)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(500)
}

// Each mode: how to open it (and any first pick that starts its preview), and where to hover.
const MODES = [
  { id: 'fillet-edge-with-preview', what: 'Fillet with one edge picked and its preview showing, hovering a second edge',
    open: async (page) => { await page.getByTestId('ui2-ribbon-fillet').click(); await pick(page, EDGE_A, 3_000) }, at: EDGE_B },
  { id: 'chamfer-edge-with-preview', what: 'Chamfer with one edge picked and its preview showing, hovering a second edge',
    open: async (page) => { await page.getByTestId('ui2-ribbon-chamfer').click(); await pick(page, EDGE_A, 3_000) }, at: EDGE_B },
  { id: 'shell-face-with-preview', what: 'Shell with the top face picked and its preview showing, hovering a side face',
    open: async (page) => { await openModify(page, 'Shell'); await pick(page, TOP, 4_000) }, at: FRONT },
  { id: 'draft-neutral-face', what: 'Draft, before anything is picked, hovering the face to pick as neutral',
    open: async (page) => { await openModify(page, 'Draft') }, at: FRONT },
  { id: 'draft-face-after-neutral', what: 'Draft with its neutral face picked, hovering a face to draft',
    open: async (page) => { await openModify(page, 'Draft'); await pick(page, FRONT, 2_000) }, at: RIGHT },
  { id: 'resize-hole-face', what: 'Resize hole, hovering the hole', open: async (page) => { await openModify(page, 'Resize hole') }, at: HOLE_RIM },
  { id: 'push-pull-face', what: 'Push/pull, hovering the top face', open: async (page) => { await page.getByTestId('ui2-ribbon-pushPull').click() }, at: TOP },
  { id: 'new-sketch-face', what: 'New sketch, hovering the top face to sketch on', open: async (page) => { await page.getByTestId('ui2-ribbon-newSketch').click() }, at: TOP },
  { id: 'plane-face', what: 'Plane, hovering the top face', open: async (page) => { await page.getByTestId('ui2-ribbon-plane').click() }, at: TOP },
  { id: 'point-vertex', what: 'Point, hovering a corner of the part', open: async (page) => { await page.getByTestId('ui2-ribbon-point').click() }, at: CORNER },
  { id: 'measure-edge', what: 'Measure, hovering an edge', open: async (page) => { await page.getByTestId('ui2-ribbon-measure').click() }, at: EDGE_A },
]

async function pick(page, at, settle) {
  await page.waitForTimeout(1_200)
  await hover(page, at, 600)
  await page.mouse.click(...at)
  await page.waitForTimeout(settle)
}

export async function hoverCensus(journey, checks) {
  const page = journey.page
  const out = journey.outDir
  for (const mode of MODES) {
    await leave(page)
    await closeMassCard(page)
    await page.mouse.click(...AWAY)
    await page.waitForTimeout(500)
    await checks.attempt(`${HOVER_CENSUS}/${mode.id}`, async () => {
      await mode.open(page)
      await page.waitForTimeout(1_200)
      await hover(page, AWAY)
      const before = await page.screenshot({ path: path.join(out, `hover-${mode.id}-before.png`) })
      await hover(page, mode.at)
      const after = await page.screenshot({ path: path.join(out, `hover-${mode.id}-after.png`) })
      const changed = await changedPixels(before, after)
      return [changed >= 40, `${mode.what}: ${changed} pixels of the part changed when the pointer moved onto it`]
    })
  }
  await leave(page)
}
