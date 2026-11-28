// @vitest-environment jsdom
//
// WO-3309: DXF and SVG come into a sketch as native sketch geometry. The New UI's import
// (src/lib/sketch/import) must make the same closed shapes as today's import into a sketch
// (toolController.importFileIntoSketch, driven here through a document port), keep the drawing's
// layers apart in its result and say what it did, doubled lines merged included.
import { beforeEach, describe, expect, it } from 'vitest'
import { bindSketcherDocument, importFileIntoSketch } from '../../lib/sketch/sketcher/toolController'
import type { SketchDocumentPort } from '../../lib/sketch/sketcher/ports'
import { createBlankSketch } from '../../lib/sketch/blankSketch'
import { bakeSketch } from '../../lib/sketch/bake'
import type { Sketch, SketchConstraint, SketchEntity } from '../../lib/sketch/types'
import type { Loop2D } from '../../types'
import { fitArcsProposal, importDrawingIntoSketch, loopPieceCounts, onLayer } from '../../lib/sketch/import'
import { fitSketchLinesAndArcs } from '../../lib/sketch/import/fitSketch'
import { liftLoops } from '../../lib/sketch/lift'

function dxf(pairs: Array<[number | string, string]>): string {
  return pairs.map(([c, v]) => `${c}\n${v}`).join('\n') + '\n'
}

const RECT_ON = (layer: string, x0: number, y0: number, w: number, h: number): Array<[number, string]> => [
  [0, 'LINE'], [8, layer], [10, `${x0}`], [20, `${y0}`], [11, `${x0 + w}`], [21, `${y0}`],
  [0, 'LINE'], [8, layer], [10, `${x0 + w}`], [20, `${y0}`], [11, `${x0 + w}`], [21, `${y0 + h}`],
  [0, 'LINE'], [8, layer], [10, `${x0 + w}`], [20, `${y0 + h}`], [11, `${x0}`], [21, `${y0 + h}`],
  [0, 'LINE'], [8, layer], [10, `${x0}`], [20, `${y0 + h}`], [11, `${x0}`], [21, `${y0}`],
]

// Two layers: a rectangle with two filleted corners and a circle on Cut, a plain rectangle on
// Engrave. Every LINE/ARC endpoint meets its neighbour exactly.
const TWO_LAYERS = dxf([
  [0, 'SECTION'], [2, 'ENTITIES'],
  [0, 'LINE'], [8, 'Cut'], [10, '10.0'], [20, '0.0'], [11, '90.0'], [21, '0.0'],
  [0, 'ARC'], [8, 'Cut'], [10, '90.0'], [20, '10.0'], [40, '10.0'], [50, '270.0'], [51, '360.0'],
  [0, 'LINE'], [8, 'Cut'], [10, '100.0'], [20, '10.0'], [11, '100.0'], [21, '60.0'],
  [0, 'LINE'], [8, 'Cut'], [10, '100.0'], [20, '60.0'], [11, '0.0'], [21, '60.0'],
  [0, 'LINE'], [8, 'Cut'], [10, '0.0'], [20, '60.0'], [11, '0.0'], [21, '10.0'],
  [0, 'ARC'], [8, 'Cut'], [10, '10.0'], [20, '10.0'], [40, '10.0'], [50, '180.0'], [51, '270.0'],
  [0, 'CIRCLE'], [8, 'Cut'], [10, '150.0'], [20, '30.0'], [40, '8.0'],
  ...RECT_ON('Engrave', 20, 20, 30, 15),
  [0, 'ENDSEC'], [0, 'EOF'],
])

// The same rectangle drawn twice on one layer, and once more on another layer.
const DOUBLED = dxf([
  [0, 'SECTION'], [2, 'ENTITIES'],
  ...RECT_ON('Cut', 0, 0, 50, 20),
  ...RECT_ON('Cut', 0, 0, 50, 20),
  ...RECT_ON('Marks', 0, 0, 50, 20),
  [0, 'ENDSEC'], [0, 'EOF'],
])

// A closed D-shape (a line and a cubic bulge) and a separate square, as SVG paths.
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="80mm" height="20mm" viewBox="0 0 80 20">
  <path stroke="#4ac3ff" fill="none" d="M 0 10 L 40 10 C 40 -5, 0 -5, 0 10 Z"/>
  <path stroke="#4ac3ff" fill="none" d="M 50 2 L 70 2 L 70 18 L 50 18 Z"/>
</svg>`

/** Today's import into a sketch, run through a document port; returns the sketch it made. */
async function todaysImport(name: string, text: string): Promise<Sketch> {
  let sketch: Sketch = createBlankSketch('layer-under-test')
  const port = {
    getSketch: () => sketch,
    ensureSketch: () => sketch,
    notice: () => {},
    beginStep: () => {},
    append: (commit: { entities: SketchEntity[]; constraints: SketchConstraint[] }, inferred: SketchConstraint[]) => {
      sketch = { ...sketch, entities: [...sketch.entities, ...commit.entities], constraints: [...sketch.constraints, ...commit.constraints, ...inferred] }
    },
  } as unknown as SketchDocumentPort
  bindSketcherDocument(port)
  await importFileIntoSketch(new File([text], name), { keepOrigin: false })
  bindSketcherDocument(null)
  return sketch
}

/** The drawing layer an entity carries (the sketch entity `layer` field). */
const layerOf = (e: SketchEntity): string | undefined => (e as { layer?: string }).layer

function sketchOf(entities: SketchEntity[], constraints: SketchConstraint[]): Sketch {
  return { ...createBlankSketch('layer-under-test'), entities, constraints }
}

/** The closed shapes a sketch bakes to: count and areas, sorted. */
function closedAreas(sketch: Sketch): number[] {
  return bakeSketch(sketch).loops.filter(l => l.closed).map(l => l.area).sort((a, b) => a - b)
}

function expectSameShapes(ours: Sketch, today: Sketch): void {
  const a = closedAreas(ours), b = closedAreas(today)
  expect(a.length).toBeGreaterThan(0)
  expect(a.length).toBe(b.length)
  a.forEach((area, i) => expect(Math.abs(area - b[i])).toBeLessThan(1e-6))
}

describe('WO-3309 DXF and SVG into native sketch geometry', () => {
  beforeEach(() => bindSketcherDocument(null))

  it('a DXF makes the same closed shapes as today\'s import, kept per drawing layer', async () => {
    const result = importDrawingIntoSketch(TWO_LAYERS, 'dxf')
    expectSameShapes(sketchOf(result.entities, result.constraints), await todaysImport('part.dxf', TWO_LAYERS))
    expect(result.layers.map(l => l.name)).toEqual(['Cut', 'Engrave'])
    expect(result.layers.map(l => l.closedShapes)).toEqual([2, 1])
    // every entity belongs to exactly one layer
    const owned = result.layers.flatMap(l => l.entityIds)
    expect(owned.slice().sort()).toEqual(result.entities.map(e => e.id).sort())
    // and carries it on the entity itself, so the sketch keeps the drawing's layers after Import
    for (const layer of result.layers) {
      for (const id of layer.entityIds) expect(layerOf(result.entities.find(e => e.id === id)!), id).toBe(layer.name)
    }
    expect(result.report).toMatchObject({ kind: 'dxf', closedShapes: 3, openChains: 0, overlapsMerged: 0 })
  })

  it('an SVG makes the same closed shapes as today\'s import', async () => {
    const result = importDrawingIntoSketch(SVG, 'svg')
    expectSameShapes(sketchOf(result.entities, result.constraints), await todaysImport('part.svg', SVG))
    expect(result.report).toMatchObject({ kind: 'svg', closedShapes: 2, overlapsMerged: 0 })
  })

  it('merges a shape drawn twice on one layer, keeps the copy on another layer and says so', async () => {
    const result = importDrawingIntoSketch(DOUBLED, 'dxf')
    expectSameShapes(sketchOf(result.entities, result.constraints), await todaysImport('doubled.dxf', DOUBLED))
    expect(closedAreas(sketchOf(result.entities, result.constraints))).toEqual([1000, 1000].map(a => expect.closeTo(a, 6)))
    expect(result.report.overlapsMerged).toBe(4)
    expect(result.layers.map(l => [l.name, l.closedShapes])).toEqual([['Cut', 1], ['Marks', 1]])
  })

  it('is native geometry: lines, arcs and circles joined by coincident constraints, nothing fixed', () => {
    const result = importDrawingIntoSketch(TWO_LAYERS, 'dxf')
    const kinds = new Set(result.entities.map(e => e.kind))
    expect([...kinds].sort()).toEqual(['arc', 'circle', 'line'])
    expect(result.constraints.length).toBeGreaterThan(0)
    expect(result.constraints.every(c => c.kind === 'coincident')).toBe(true)
    expect(result.entities.every(e => !e.construction)).toBe(true)
  })

  it('keeps the drawing origin when asked, as today\'s Settings choice does', () => {
    const centred = importDrawingIntoSketch(DOUBLED, 'dxf')
    const kept = importDrawingIntoSketch(DOUBLED, 'dxf', { keepOrigin: true })
    const minX = (es: SketchEntity[]) => Math.min(...es.flatMap(e => e.kind === 'line' ? [e.start.x, e.end.x] : []))
    expect(minX(kept.entities)).toBeCloseTo(0, 9)
    expect(minX(centred.entities)).toBeCloseTo(-25, 9)
    expect(kept.report.origin).toBe('drawing')
  })
})

describe('WO-3309 Fit arcs proposal', () => {
  it('fits a many-sided circle into arcs and counts the pieces before and after', () => {
    const points = Array.from({ length: 720 }, (_, i) => ({ x: 20 * Math.cos(i * Math.PI / 360), y: 20 * Math.sin(i * Math.PI / 360) }))
    const loop: Loop2D = { id: 'c', points, closed: true, type: 'contour', layerId: 'L', area: 0 }
    const proposal = fitArcsProposal([loop], 0.02)
    expect(proposal.before).toEqual({ lines: 720, arcs: 0 })
    expect(proposal.after.arcs).toBeGreaterThan(0)
    expect(proposal.after.lines + proposal.after.arcs).toBeLessThan(10)
    expect(loopPieceCounts(proposal.proposed)).toEqual(proposal.after)
  })
})

describe('WO-3309 Fit arcs on the open sketch', () => {
  it('refits only the plain lines and arcs, keeps everything else, and the shape stays put', () => {
    const points = Array.from({ length: 720 }, (_, i) => ({ x: 20 * Math.cos(i * Math.PI / 360), y: 20 * Math.sin(i * Math.PI / 360) }))
    const lifted = liftLoops([{ id: 'c', points, closed: true, type: 'contour', layerId: 'L', area: 0 }])
    const kept: SketchEntity[] = [
      { id: 'hole', kind: 'circle', center: { x: 50, y: 0 }, radius: 3 } as SketchEntity,
      { id: 'guide', kind: 'line', start: { x: -30, y: 0 }, end: { x: 30, y: 0 }, construction: true } as SketchEntity,
    ]
    const sketch = sketchOf([...lifted.entities, ...kept], lifted.constraints)
    const fit = fitSketchLinesAndArcs(sketch, 0.02)
    expect(fit, 'a sketch of plain lines has something to fit').not.toBeNull()
    expect(fit!.fit.before).toEqual({ lines: 720, arcs: 0 })
    expect(fit!.fit.after.arcs).toBeGreaterThan(0)
    expect(fit!.fit.after.lines + fit!.fit.after.arcs).toBeLessThan(10)
    const next = fit!.apply()
    expect(next.entities.filter(e => e.id === 'hole' || e.id === 'guide')).toHaveLength(2)
    const replaced = new Set(fit!.replaced)
    expect(replaced.size).toBe(720)
    expect(next.entities.some(e => replaced.has(e.id))).toBe(false)
    expect(next.constraints.some(c => JSON.stringify(c).split('"').some(t => replaced.has(t)))).toBe(false)
    const outline = (sk: Sketch) => bakeSketch(sk).loops.filter(l => l.closed).map(l => l.area).sort((a, b) => b - a)[0]
    const after = outline({ ...sketch, ...next })
    expect(Math.abs(after - outline(sketch)) / outline(sketch)).toBeLessThan(1e-3)
  })

  it('leaves a chain that carries a dimension or constraint as drawn, so Apply drops none', () => {
    const points = Array.from({ length: 720 }, (_, i) => ({ x: 20 * Math.cos(i * Math.PI / 360), y: 20 * Math.sin(i * Math.PI / 360) }))
    const free = liftLoops([{ id: 'c', points, closed: true, type: 'contour', layerId: 'L', area: 0 }], { newId: (() => { let n = 0; return () => `f${n++}` })() })
    const square = [{ x: 40, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 20 }, { x: 40, y: 20 }]
    const held = liftLoops([{ id: 's', points: square, closed: true, type: 'contour', layerId: 'L', area: 0 }], { newId: (() => { let n = 0; return () => `h${n++}` })() })
    const firstLine = held.entities[0].id
    const flat = { id: 'flat', kind: 'horizontal', line: firstLine } as SketchConstraint
    const width = { id: 'w', kind: 'distance', driving: true, value: 20, a: { entityId: firstLine, site: 'start' }, b: { entityId: firstLine, site: 'end' } }
    const sketch: Sketch = { ...sketchOf([...free.entities, ...held.entities], [...free.constraints, ...held.constraints, flat]), dimensions: [width as never] }
    const found = fitSketchLinesAndArcs(sketch, 0.02)
    expect(found, 'the free chain has something to fit').not.toBeNull()
    const fit = found!
    expect(new Set(fit.replaced)).toEqual(new Set(free.entities.map(e => e.id)))
    const next = fit.apply()
    for (const e of held.entities) expect(next.entities.some(n => n.id === e.id), e.id).toBe(true)
    for (const c of [...held.constraints, flat]) expect(next.constraints.some(n => n.id === c.id), c.id).toBe(true)
    expect(next.dimensions.map(d => d.id)).toEqual(['w'])
  })

  it('leaves a chain a pattern or an offset depends on as drawn, so Apply removes nothing they reference', () => {
    const ring = (r: number, cx: number) => Array.from({ length: 720 }, (_, i) => ({ x: cx + r * Math.cos(i * Math.PI / 360), y: r * Math.sin(i * Math.PI / 360) }))
    const lift = (pts: { x: number; y: number }[], tag: string) =>
      liftLoops([{ id: tag, points: pts, closed: true, type: 'contour', layerId: 'L', area: 0 }], { newId: (() => { let n = 0; return () => `${tag}${n++}` })() })
    const free = lift(ring(20, 0), 'f'), offsetSource = lift(ring(12, 60), 'o'), patternSource = lift(ring(12, 120), 'p')
    // an offset of the second ring, and a pattern of the third
    const offset = { id: 'off', kind: 'circle', center: { x: 60, y: 0 }, radius: 14, construction: false,
      offsetLink: { id: 'link', source: offsetSource.entities.map(e => ({ entityId: e.id, forward: true })), closed: true } } as unknown as SketchEntity
    const pattern = { id: 'pat', sources: patternSource.entities.map(e => e.id), values: { kind: 'linear' }, members: [], suppressed: [] }
    const sketch: Sketch = {
      ...sketchOf([...free.entities, ...offsetSource.entities, ...patternSource.entities, offset], [...free.constraints, ...offsetSource.constraints, ...patternSource.constraints]),
      patterns: [pattern as never],
    }
    const found = fitSketchLinesAndArcs(sketch, 0.02)
    expect(found, 'the free ring has something to fit').not.toBeNull()
    expect(new Set(found!.replaced)).toEqual(new Set(free.entities.map(e => e.id)))
    const next = found!.apply()
    for (const e of [...offsetSource.entities, ...patternSource.entities, offset]) expect(next.entities.some(n => n.id === e.id), e.id).toBe(true)
  })

  it('leaves out of the refit every entity anything else in the sketch refers to, whatever the kind of reference', () => {
    const ring = (r: number, cx: number) => Array.from({ length: 720 }, (_, i) => ({ x: cx + r * Math.cos(i * Math.PI / 360), y: r * Math.sin(i * Math.PI / 360) }))
    const lift = (pts: { x: number; y: number }[], tag: string) =>
      liftLoops([{ id: tag, points: pts, closed: true, type: 'contour', layerId: 'L', area: 0 }], { newId: (() => { let n = 0; return () => `${tag}${n++}` })() })
    const free = lift(ring(20, 0), 'f'), onPath = lift(ring(12, 60), 'p'), topKey = lift(ring(12, 120), 't')
    const unknownKind = lift(ring(12, 180), 'u'), jointRef = lift(ring(12, 240), 'j')
    const text = { id: 'label', kind: 'text', at: { x: 0, y: 0 }, text: 'ABC', height: 3, fontStyle: 'single-line', construction: false, pathId: onPath.entities[3].id } as unknown as SketchEntity
    const stranger = { id: 'stranger', kind: 'hologram', construction: false, anchoredTo: { entityId: unknownKind.entities[5].id } } as unknown as SketchEntity
    const sketch = {
      ...sketchOf([...free.entities, ...onPath.entities, ...topKey.entities, ...unknownKind.entities, ...jointRef.entities, text, stranger],
        [...free.constraints, ...onPath.constraints, ...topKey.constraints, ...unknownKind.constraints, ...jointRef.constraints]),
      // a top-level field this code has never heard of, and one that names a joint constraint
      gizmos: [{ id: 'g', target: topKey.entities[7].id }],
      notes: { about: jointRef.constraints[0].id },
    } as Sketch
    const found = fitSketchLinesAndArcs(sketch, 0.02)
    expect(found, 'the free ring has something to fit').not.toBeNull()
    expect(new Set(found!.replaced)).toEqual(new Set(free.entities.map(e => e.id)))
    const next = found!.apply()
    for (const e of [...onPath.entities, ...topKey.entities, ...unknownKind.entities, ...jointRef.entities, text, stranger]) expect(next.entities.some(n => n.id === e.id), e.id).toBe(true)
    for (const c of [...onPath.constraints, ...topKey.constraints, ...unknownKind.constraints, ...jointRef.constraints]) expect(next.constraints.some(n => n.id === c.id), c.id).toBe(true)
  })

  it('keeps a real closing edge shorter than the importer sampling gap, so the shape does not change', () => {
    // 100 x 10 plate with a 0.5 mm chamfer on one corner; the chamfer (0.71 mm) is the closing edge
    const points = [{ x: 0.5, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 10 }, { x: 0, y: 10 }, { x: 0, y: 0.5 }]
    const plate = liftLoops([{ id: 'plate', points, closed: true, type: 'contour', layerId: 'L', area: 0 }], { newId: (() => { let n = 0; return () => `e${n++}` })() })
    expect(plate.entities, 'the plate is five lines').toHaveLength(5)
    const sketch = sketchOf(plate.entities, plate.constraints)
    const area = (sk: Sketch) => bakeSketch(sk).loops.filter(l => l.closed).map(l => l.area).sort((a, b) => b - a)[0]
    expect(area(sketch)).toBeCloseTo(999.875, 6)
    const found = fitSketchLinesAndArcs(sketch, 0.02)
    expect(found, 'the plate has something to refit').not.toBeNull()
    const next = found!.apply()
    expect(next.entities, 'every edge survives, the chamfer included').toHaveLength(5)
    expect(area({ ...sketch, ...next })).toBeCloseTo(999.875, 6)
  })

  it('keeps each refitted chain on its drawing layer', () => {
    const ring = (r: number, cx: number) => Array.from({ length: 720 }, (_, i) => ({ x: cx + r * Math.cos(i * Math.PI / 360), y: r * Math.sin(i * Math.PI / 360) }))
    const on = (layer: string, pts: { x: number; y: number }[], tag: string) => {
      const l = liftLoops([{ id: tag, points: pts, closed: true, type: 'contour', layerId: 'L', area: 0 }], { newId: (() => { let n = 0; return () => `${tag}${n++}` })() })
      return { entities: l.entities.map(e => onLayer(e, layer)), constraints: l.constraints }
    }
    const cut = on('Cut', ring(20, 0), 'c'), mark = on('Engrave', ring(12, 60), 'm')
    const sketch = sketchOf([...cut.entities, ...mark.entities], [...cut.constraints, ...mark.constraints])
    const found = fitSketchLinesAndArcs(sketch, 0.02)
    expect(found, 'both rings have something to fit').not.toBeNull()
    const layers = found!.apply().entities.map(layerOf).sort()
    expect(layers).toEqual(['Cut', 'Engrave'])
  })

  it('has nothing to fit in a sketch with no plain lines or arcs', () => {
    expect(fitSketchLinesAndArcs(sketchOf([{ id: 'hole', kind: 'circle', center: { x: 0, y: 0 }, radius: 3 } as SketchEntity], []), 0.02)).toBeNull()
  })
})
