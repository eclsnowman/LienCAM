// @vitest-environment jsdom
// A new part joins a stock (the owner 11-04, 12:15 PM CT; the Architect's five rules; design approved on
// #468, issuecomment-6638733302). One test per route that makes a part (the design's table, 1-9),
// the rules (made from a setup: unasked; one setup with its stock: unasked; else the "Goes into"
// choice, preselected), auto stock grows and only its setups go out of date with a reason that
// names the part, fixed stock places the part inside and says plainly when it does not fit (it never
// refuses), a later body joins the part's stock, and an old project reopens byte-identical.
import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { resolveMessage } from '../../notices'
import type { MessageKey } from '../../notices/types'
import { useCamStore, outdatedReasonText } from '../../store'
import { addAutoStockRow, addFixedStockRow } from '../../store/slices/setup'
import { partLinksOf } from '../../lib/project/beds'
import { adoptAsPart } from '../../store/slices/parts'
import { newPart } from '../../ui2/model/newPart'
import { newPartIn } from '../../ui2/model/designHomeActions'
import { closeOpenPart } from '../../ui2/model/openPart'
import {
  chooseDestination, destinationChoices, fitCheck, pendingDestination, planStockOnly, refreshPartStock,
  settleDestinations, stockRowsOfPart,
} from '../../ui2/model/partDestination'
import type { ImportedGeometry, Project, Setup } from '../../types'
import { setupStockFacts } from '../../ui2/setup/setupStock'
import { addPartsToSetup, IMPORT_GAP_MM } from '../../ui2/setup/setupWorkflow'
import { geometryWorldBounds } from '../../store/dispatchGeo'

const s2 = (key: string, vars?: Record<string, string>) => resolveMessage(`ui2-design.s2:${key}` as MessageKey, vars)
const state = () => useCamStore.getState()
const base = state().project
const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }
const READY = { id: 'op1', name: 'Pocket 1', status: 'ready', toolpathMoves: [], params: { geometryId: 'g-other' }, geometrySelections: [] }

function setup(id: string, name: string, stockId: string | undefined): Setup {
  return {
    id, name, notes: '', operations: [{ ...READY, id: `${id}-op` }], partLinks: [],
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: `wcs-${id}`, label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 }, ...(stockId ? { stockId } : {}),
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } },
  } as unknown as Setup
}

/** A flat row the part draws: a w x h square at (x, y). */
function flatRow(id: string, partId: string, w = 10, h = 10, x = 0, y = 0): ImportedGeometry {
  return {
    id, name: 'Sketch', filename: 'Sketch', type: 'curves_2d', format: 'sketch', loaded: true, partItemId: partId, ...pose,
    layers2d: [{ id: 'L', name: 'Layer', visible: true }],
    loops: [{ id: `${id}-o`, layerId: 'L', closed: true, type: 'contour', area: w * h,
      points: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }] }],
    boundingBox: { min: { x, y, z: 0 }, max: { x: x + w, y: y + h, z: 0 }, size: { x: w, y: h, z: 0 }, center: { x: x + w / 2, y: y + h / 2, z: 0 } },
  } as unknown as ImportedGeometry
}

const addRow = (row: ImportedGeometry) => { useCamStore.setState(st => ({ project: { ...st.project, geometry: [...st.project.geometry, row] } })) }
const setups = (list: Setup[], active: string) => { useCamStore.setState(st => ({ project: { ...st.project, setups: list, activeSetupId: active } })) }
const setupOf = (id: string) => state().project.setups.find(x => x.id === id)!
const linked = (setupId: string) => partLinksOf(state().project, setupOf(setupId)).map(l => l.partId)
const rowStock = (id: string) => state().project.geometry.find(g => g.id === id)?.stockId
const lastLine = () => state().consoleEvents.at(-1)?.message
const autoName = (id: string) => (state().project.sceneStock.autoStocks ?? []).find(a => a.id === id)!.name
const src = (file: string) => fs.readFileSync(path.resolve(__dirname, '../../', file), 'utf8')

/** Two stocks: Auto Stock 1 (Setup A) and Block 1, a 100 x 100 x 20 fixed stock (Setup B). */
function twoStocks(): { auto: string; fixed: string } {
  const auto = addAutoStockRow(n => `Auto Stock ${n}`)
  const fixed = addFixedStockRow(n => `Block ${n}`)
  state().updateFixedStock(fixed, { width: 100, height: 100, depth: 20, position: { x: 200, y: 0, z: 0 } }, { rideFixture: false })
  setups([setup('sa', 'Setup A', auto), setup('sb', 'Setup B', fixed)], 'sa')
  return { auto, fixed }
}

beforeEach(() => {
  closeOpenPart()
  state().newProject()
  useCamStore.setState({ workspace: 'cam', activeModal: null, activeSketch: null, activeModelItemId: null })
})

describe('rules', () => {
  it('rule 1 / route 1: New part on a setup goes into that setup and its stock, unasked', () => {
    const { fixed } = twoStocks()
    const id = newPartIn('sb')
    expect(pendingDestination(id)).toEqual({ dest: { setupId: 'sb', stockId: fixed }, ask: false })
    addRow(flatRow('r1', id))
    expect(linked('sb')).toEqual([id])
    expect(linked('sa')).toEqual([])
    expect(rowStock('r1')).toBe(fixed)
    expect(pendingDestination(id)).toBeUndefined()
    // the setup card's "Parts in stock" lists it, ticked (it listed only imported rows before)
    expect(setupStockFacts(state().project, setupOf('sb')).parts.map(p => [p.geo.id, p.inStock])).toEqual([['r1', true]])
  })

  it('rule 5: one setup with its stock is not asked; no setups is not asked either', () => {
    const auto = addAutoStockRow(n => `Auto Stock ${n}`)
    setups([setup('sa', 'Setup A', auto)], 'sa')
    expect(pendingDestination(newPart())).toEqual({ dest: { setupId: 'sa', stockId: auto }, ask: false })
    setups([], '')
    expect(pendingDestination(newPart())).toEqual({ dest: null, ask: false })
  })

  it('rule 4: with two stocks the part bar asks, preselected to the active setup\'s stock', () => {
    const { auto, fixed } = twoStocks()
    const id = newPart()
    expect(pendingDestination(id)).toEqual({ dest: { setupId: 'sa', stockId: auto }, ask: true })
    const choices = destinationChoices(state().project)
    expect(choices.map(c => c.label)).toEqual([
      s2('goesIntoChoice', { setup: 'Setup A', stock: autoName(auto) }), s2('goesIntoChoice', { setup: 'Setup B', stock: 'Block 1' }),
      s2('goesIntoNewAuto', { setup: 'Setup A' }), s2('goesIntoNone'),
    ])
    chooseDestination(id, choices[1].dest)
    addRow(flatRow('r1', id, 10, 10))
    expect(linked('sb')).toEqual([id])
    expect(rowStock('r1')).toBe(fixed)
  })

  it('"New auto stock" makes one, binds the setup to it and puts the part in it', () => {
    twoStocks()
    const id = newPart()
    chooseDestination(id, destinationChoices(state().project).find(c => c.id === 'new-auto')!.dest)
    addRow(flatRow('r1', id))
    const stockId = setupOf('sa').wcs.stockId!
    const n = state().project.sceneStock.autoStocks!.length
    expect(autoName(stockId)).toBe(resolveMessage('ui2-setup.m3b8:stockNewAuto' as MessageKey, { n: String(n) }))
    expect(rowStock('r1')).toBe(stockId)
  })

  it('rule 2: an auto stock grows, and only the setups that cut it go out of date, naming the part', () => {
    const { auto } = twoStocks()
    const id = newPart()
    addRow(flatRow('r1', id))
    expect(rowStock('r1')).toBe(auto)
    const a = setupOf('sa').operations[0]
    expect(a.status).toBe('outdated')
    expect(outdatedReasonText(a.outdatedReason!)).toBe(resolveMessage('console-and-operator-messages:outdatedReasonPartJoined' as MessageKey, { part: 'Part 1', stock: autoName(auto) }))
    expect(setupOf('sb').operations[0].status).toBe('ready')
  })

  it('rule 3: a fixed stock gets the part inside it, centred on its bottom; a part that fits says nothing', () => {
    const { fixed } = twoStocks()
    const id = newPartIn('sb')
    const before = state().consoleEvents.length
    addRow(flatRow('r1', id, 10, 10))
    const row = state().project.geometry.find(g => g.id === 'r1')!
    const stock = state().project.stocks!.find(x => x.id === fixed)!
    // the 10 x 10 square sits centred on the block
    expect(row.position.x + 5).toBeCloseTo(stock.position.x + stock.bounds.min.x + 50, 3)
    expect(row.position.y + 5).toBeCloseTo(stock.position.y + stock.bounds.min.y + 50, 3)
    expect(state().consoleEvents.slice(before).some(e => e.severity === 'warning')).toBe(false)
  })

  it('the fit check only informs: an oversized part on a fixed stock is placed, linked, and the line says so', () => {
    twoStocks()
    const id = newPartIn('sb')
    addRow(flatRow('r1', id, 150, 40))
    expect(linked('sb')).toEqual([id])
    expect(lastLine()).toContain('Part 1')
    expect(lastLine()).toContain('Block 1')
    expect(state().consoleEvents.at(-1)?.severity).toBe('warning')
    expect(fitCheck(id)).toBe(false)
  })

  it('a later body joins the part\'s stock at Done', () => {
    const { auto } = twoStocks()
    const id = newPartIn('sa')
    addRow(flatRow('r1', id))
    addRow({ ...flatRow('r2', 'x'), id: 'b2', format: 'model', type: 'mesh', modelItemId: id, partItemId: undefined } as unknown as ImportedGeometry)
    refreshPartStock(id)
    expect(stockRowsOfPart(state().project, id).map(g => g.stockId)).toEqual([auto])
  })
})

// The owner 11-04 (19:36Z): "parts added to a stock should place not ontop of eachother ... rough place
// it not ontop of the other". A part that comes into a setup lands right of the setup's parts with a
// 10 mm gap (the import rule, A-14); the user nests or places it by hand from there.
describe('rough placement: never on top of the setup\'s parts', () => {
  const box = (id: string) => geometryWorldBounds(state().project.geometry.find(g => g.id === id)!)!
  const move = (id: string, x: number) => {
    const g = state().project.geometry.find(r => r.id === id)!
    state().updateGeometryTransform(id, { ...g.position, x }, g.rotation)
  }

  it('a new part joining an auto stock sits right of the part already there', () => {
    twoStocks()
    addRow(flatRow('r1', newPartIn('sa'), 30, 20))
    addRow(flatRow('r2', newPartIn('sa'), 10, 10))
    expect(box('r2').min.x).toBeCloseTo(box('r1').max.x + IMPORT_GAP_MM, 6)
    // a third goes right of both
    addRow(flatRow('r3', newPartIn('sa'), 10, 10))
    expect(box('r3').min.x).toBeCloseTo(box('r2').max.x + IMPORT_GAP_MM, 6)
  })

  it('a second part in a fixed stock is not centred on top of the first', () => {
    twoStocks()
    addRow(flatRow('r1', newPartIn('sb'), 10, 10))
    addRow(flatRow('r2', newPartIn('sb'), 10, 10))
    expect(box('r2').min.x).toBeCloseTo(box('r1').max.x + IMPORT_GAP_MM, 6)
  })

  it('"Add part" puts a part that would overlap beside the setup\'s parts', () => {
    twoStocks()
    addRow(flatRow('r1', newPartIn('sa'), 30, 20))
    const id = newPartIn('sb')
    addRow(flatRow('r2', id, 10, 10))
    move('r2', 0)
    addPartsToSetup('sa', [{ partId: id, partKind: 'model-item' }])
    expect(box('r2').min.x).toBeCloseTo(box('r1').max.x + IMPORT_GAP_MM, 6)
  })

  it('at its first Done a part that grew onto another moves beside it; one placed by hand later stays', () => {
    twoStocks()
    addRow(flatRow('r1', newPartIn('sa'), 30, 20))
    const id = newPartIn('sa')
    addRow(flatRow('r2', id, 10, 10))
    move('r2', 5)
    refreshPartStock(id)
    expect(box('r2').min.x).toBeCloseTo(box('r1').max.x + IMPORT_GAP_MM, 6)
    move('r2', 5)
    refreshPartStock(id)
    expect(box('r2').min.x).toBeCloseTo(5, 6)
  })
})

describe('every route that makes a part', () => {
  it('route 2: the Design home\'s New part menu goes to the bed\'s setup, or "In no setup" to none', () => {
    twoStocks()
    const id = newPartIn(null)
    expect(pendingDestination(id)).toEqual({ dest: null, ask: false })
    addRow(flatRow('r1', id))
    expect(linked('sa')).toEqual([])
    expect(rowStock('r1')).toBeUndefined()
    expect(src('ui2/model/DesignHome.tsx')).toMatch(/newPartIn\(b\.targetSetupId\)/)
  })

  it.each([
    ['route 3: Tab home', 'ui2/home/TabHome.tsx'],
    ['route 4: part switcher', 'ui2/model/ModelSwitcher.tsx'],
    ['route 5: empty feature card', 'ui2/model/FeatureCard.tsx'],
    ['route 6: arming a sketch tool', 'ui2/sketch/armStarts.ts'],
  ])('%s makes the part through newPart(), which plans its destination', (_route, file) => {
    expect(src(file)).toMatch(/\bnewPart\(\)/)
    twoStocks()
    const id = newPart()
    expect(pendingDestination(id)?.dest?.setupId).toBe('sa')
  })

  it('route 7: Import keeps its own stock chooser and plans nothing here', () => {
    expect(src('lib/import/importGeometryFile.ts')).toContain('promptAndApplyImportStockChoice')
    expect(src('ui2/model/newPart.ts')).toMatch(/export function importPart\(\): void \{\n\s+pickAndImport\('part'\)\n\}/)
  })

  it('route 8: a layer of an older sketch made a part keeps its row\'s stock, and is not asked', () => {
    const { fixed } = twoStocks()
    addRow({ ...flatRow('old', 'none'), partItemId: undefined, format: 'dxf', type: 'dxf' } as unknown as ImportedGeometry)
    state().setStockMembership('old', fixed)
    const id = adoptAsPart('old', 'L')
    expect(id).not.toBeNull()
    settleDestinations()
    expect(pendingDestination(id!)).toBeUndefined()
    expect(rowStock('old')).toBe(fixed)
  })

  it('route 9: Convert to model keeps the drawing\'s stock for the new model\'s bodies', () => {
    expect(src('ui2/setup/layerCommands.ts')).toMatch(/planStockOnly\(done\.itemId, from\)/)
    const { fixed } = twoStocks()
    state().addModelItem()
    const id = state().project.modelItems!.at(-1)!.id
    planStockOnly(id, fixed)
    addRow({ ...flatRow('b1', 'x'), format: 'model', type: 'mesh', modelItemId: id, partItemId: undefined } as unknown as ImportedGeometry)
    expect(rowStock('b1')).toBe(fixed)
    expect(linked('sa')).toEqual([])
    expect(setupOf('sb').operations[0].status).toBe('ready')
  })
})

describe('an old project', () => {
  it('reopens byte-identical: nothing waits on its parts and nothing is written', () => {
    const file = path.resolve(__dirname, '../../../Example Projects/Full Suite.camproject')
    const project = JSON.parse(fs.readFileSync(file, 'utf8')) as Project
    state().setProject(project)
    const sha = () => createHash('sha256').update(JSON.stringify(state().project)).digest('hex')
    const before = sha()
    // a geometry change runs the settle, as an edit would
    useCamStore.setState(st => ({ project: { ...st.project, geometry: [...st.project.geometry] } }))
    settleDestinations()
    expect(sha()).toBe(before)
    for (const m of state().project.modelItems ?? []) expect(pendingDestination(m.id)).toBeUndefined()
    expect(base).toBeDefined()
  })
})
