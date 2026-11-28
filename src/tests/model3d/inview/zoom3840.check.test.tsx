// @vitest-environment jsdom
// The 3840 check for in-view editing (B1-B14). At 3840 the New UI shell runs at Auto zoom 1.5.
// projectToCanvas answers in screen px, while every grip, arc and value box is laid out in the
// shell's zoomed CSS px. Each overlay must divide by the zoom, or it lands 1.5x as far from the
// view's corner as its geometry (B9 fixed the handles and anchored boxes, B11b the sketch surface).
// This pins it three ways:
//   1. every handle a batch added, placed at zoom 1.5, sits exactly where the same screen point
//      lands in CSS px (and not at the raw screen point);
//   2. the anchored value box (AnchoredValueEntry) and the sketch surface (dimension labels, the
//      draw value box, the B5/B7/B10/B11 boxes) do the same;
//   3. a source census: every file that calls projectToCanvas either divides by cssZoomOf or is
//      listed below with the reason it does not need to, so a new overlay host can't skip it.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProfileRegion } from '../../../geom/geom-service'
import type { SceneRuntime } from '../../../components/model3d/sceneRuntime'
import {
  angleHandleSpec, edgeHandleSpecs, extrudeHandleSpecs, faceAngleHandleSpecs, faceArc, faceRimHandleSpecs,
  holePatternHandleSpecs, linearHandleSpec, planeAngleHandleSpecs, planeArc, planeHandleSpecs, reliefDepthHandleSpecs, resizeHoleHandleSpecs, type HandleSpec,
} from '../../../components/model3d/inview/handleSpec'
import { place } from '../../../components/model3d/inview/placeHandle'
import { depthHandle, startHandle, stepdownHandle, stockHandle } from '../../../ui2/toolpath/depthArrowSpec'
import { AnchoredValueEntry } from '../../../components/model3d/workbench/AnchoredValueEntry'
import { createWorkbenchOverlaySurface } from '../../../components/model3d/workbench/workbenchOverlaysPort'

const ZOOM = 1.5 // the shell's Auto zoom at 3840

/** A fake camera in screen px: offset and skewed so no world axis maps onto a screen axis. */
const screen = (p: { x: number; y: number; z: number }) => ({ x: 900 + 6 * p.x + 2.5 * p.y, y: 700 - 6 * p.z + 1.5 * p.y - 0.5 * p.x })
/** An overlay element drawn at CSS zoom `k`, as cssZoomOf reads it (currentCSSZoom). */
const zoomedAt = (k: number) => ({ currentCSSZoom: k }) as unknown as Element
const runtimeDividedBy = (k: number) =>
  ({ projectToCanvas: (p: { x: number; y: number; z: number }) => { const s = screen(p); return { x: s.x / k, y: s.y / k } } }) as unknown as SceneRuntime

/** What the view resolves an edge, face-rim or plane handle against (InViewHandles' resolvers): a side
 *  wall's frame, so a draft pulled along +Z has a hinge on it. */
const FRAME = { anchor: [4, 6, 10] as const, dir: [0, 0, 1] as const, normal: [1, 0, 0] as const, xDir: [1, 0, 0] as const, length: 20 }
function resolved(spec: HandleSpec): HandleSpec {
  if (spec.edgeId === undefined && spec.faceId === undefined && spec.planeId === undefined) return spec
  if (spec.kind === 'angular') {
    const arc = spec.faceId !== undefined ? faceArc(spec, FRAME) : planeArc(spec, FRAME)
    if (arc === null) throw new Error(`${spec.fieldId}: no arc`)
    return arc
  }
  return { ...spec, anchor: FRAME.anchor, dir: FRAME.dir }
}

const rectProfile: ProfileRegion = {
  sketchId: 'S1',
  plane: { origin: { x: 0, y: 0, z: 5 }, normal: { x: 0, y: 0, z: 1 }, xDir: { x: 1, y: 0, z: 0 } },
  loops: [[[0, 0], [20, 0], [20, 10], [0, 10]].map((a, i, all) => ({ kind: 'line' as const, a: a as [number, number], b: all[(i + 1) % all.length] as [number, number], srcId: `l${i}` }))],
}
const extrude = { profiles: [rectProfile], distance: 15, direction: 'up' as const, endCondition: 'blind', expressionBound: false, label: 'Distance' }
const holeFace = { seed: [10, 20, 5] as const, normal: [0, 0, 1] as const, u: [0, 1, 0] as const, v: [-1, 0, 0] as const }
const holeLabels = { spacing: 'Spacing', radius: 'Radius', startAngle: 'Start angle' }

/** Every handle the in-view batches added, by batch. */
const HANDLES: Record<string, HandleSpec[]> = {
  'B1 Extrude distance': extrudeHandleSpecs(extrude),
  'B1 Extrude symmetric': extrudeHandleSpecs({ ...extrude, endCondition: 'symmetric' }),
  'B2 Fillet / Chamfer on an edge': edgeHandleSpecs({ fieldId: 'radius', label: 'Radius', value: 2, edgeIds: ['e1'] }),
  'B3 Shell on a face rim': faceRimHandleSpecs({ fieldId: 'thickness', label: 'Thickness', value: 1.5, faceIds: ['f1'] }),
  'B4a Offset plane (behind the plane)': planeHandleSpecs({ fieldId: 'offset', label: 'Offset', value: -8, planeId: 'p1' }),
  'B4b Hole depth and diameter': [
    linearHandleSpec({ fieldId: 'depth', label: 'Depth', value: 12, anchor: [10, 20, 5], dir: [0, 0, -1] }),
    linearHandleSpec({ fieldId: 'diameter', label: 'Diameter', value: 6, anchor: [10, 20, 5], dir: [1, 0, 0], scale: 0.5 }),
  ],
  'B4c Revolve angle': angleHandleSpec({ fieldId: 'angle', label: 'Angle', value: 270, axisOrigin: [0, 0, 0], axisDir: [0, 1, 0], from: [10, 0, 0], min: 0, max: 360 }),
  'B4d Draft angle on a face': faceAngleHandleSpecs({ fieldId: 'angle', label: 'Angle', value: 5, faceIds: ['f1'], from: [0, 0, 1], min: -89, max: 89 }),
  'B4d Plane at an angle': planeAngleHandleSpecs({ fieldId: 'angle', label: 'Angle', value: 30, planeId: 'p1', hinge: 'x' }),
  'B8 Hole pattern row': holePatternHandleSpecs({ ...holeFace, labels: holeLabels, placement: { kind: 'linear', count: 4, spacing: 7.5 } }),
  'B8 Hole pattern bolt circle': holePatternHandleSpecs({ ...holeFace, labels: holeLabels, placement: { kind: 'circular', count: 6, radius: 12, startAngleDeg: 30 } }),
  'B9 Feature pattern spacing': [linearHandleSpec({ fieldId: 'spacing', label: 'Spacing', value: 25, anchor: [0, 0, 0], dir: [1, 0, 0], scale: 2 })],
  'B12 Extrude Thin wall': extrudeHandleSpecs({ ...extrude, thin: { thickness: 3, side: 'outside', label: 'Wall' } }),
  'B13 Relief depth (Engrave)': reliefDepthHandleSpecs({ label: 'Depth', face: { centre: { x: 10, y: 20, z: 5 }, xDir: { x: 1, y: 0, z: 0 }, yDir: { x: 0, y: 1, z: 0 }, normal: { x: 0, y: 0, z: 1 } }, offsetXMm: 2, offsetYMm: 0, baseMm: 0.5, depthMm: 3, cut: true }),
  'B14 Resize hole diameter': resizeHoleHandleSpecs({ label: 'Resize hole', featureKey: 'hole:10:20:0:0:0:-1:3', anchorPoint: { x: 10, y: 20, z: 4 }, diameter: 6 }),
  'G1 Toolpath depth arrow (the Toolpath view)': [depthHandle([30, 10], -12, 0, 'Target end')],
  'G2 Toolpath Stepdown and Material start (the Toolpath view)': [
    stepdownHandle([30, 10], 0, { key: 'passes.stepdown', labelKey: 'x', min: 0.01, value: 2 }, 'Stepdown'),
    startHandle([60, 40], { key: 'heightPlan.explicitStartWcsMm', labelKey: 'x', min: 0, value: 1 }, -6, 'Material start'),
  ],
  'G9 Toolpath Stock to leave (the Toolpath view)': [stockHandle({ at: [20, 10, -4], toward: [0, -1, 0] }, { key: 'passes.stockToLeave', labelKey: 'x', min: 0, value: 0.5 }, 'Stock to leave')],
  'any: a tiny value still gets its shortest arrow': [linearHandleSpec({ fieldId: 'depth', label: 'Depth', value: 0.01, anchor: [0, 0, 0], dir: [0, 0, 1] })],
}

const rect = (x: number, y: number, w: number, h: number) =>
  ({ x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, toJSON: () => ({}) }) as DOMRect

/** The anchored box (Push/Pull, Move, Rotate, reference image...) placed off a projection, in a
 *  container whose zoom is `zoom`. Its container and the card are measured in SCREEN px, as the
 *  browser reports them inside a CSS zoom. Returns the card's left/top (CSS px). */
function boxAt(projected: { x: number; y: number }, zoom: number): { left: number; top: number } {
  vi.useFakeTimers()
  const container = document.createElement('div')
  container.getBoundingClientRect = () => rect(0, 0, 1600 * zoom, 1000 * zoom)
  document.body.appendChild(container)
  const zoomed = vi.spyOn(HTMLElement.prototype, 'currentCSSZoom' as never, 'get' as never)
  ;(zoomed as unknown as { mockReturnValue(v: number): void }).mockReturnValue(zoom)
  const { getByTestId, unmount } = render(
    <AnchoredValueEntry testId="entry" anchorWorldPoint={{ x: 0, y: 0, z: 0 }} projectToCanvas={() => projected}
      title="Push/Pull" currentValueLabel="Convention" currentValueText="+ pulls" deltaLabel="Offset" initialDraft="0"
      validate={() => ({ ok: true, deltaText: '+0 mm' })} onApply={async () => undefined} onCancel={() => {}} />,
    { container },
  )
  act(() => { vi.advanceTimersByTime(20) })
  const card = getByTestId('entry') as HTMLElement
  card.getBoundingClientRect = () => rect(0, 0, 200 * zoom, 160 * zoom)
  act(() => { vi.advanceTimersByTime(20) })
  const out = { left: parseFloat(card.style.left), top: parseFloat(card.style.top) }
  unmount(); container.remove()
  return out
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers() })

describe('3840 check: in-view handles land on their geometry in the zoomed shell', () => {
  it('every batch lists at least one handle here (a builder that returns none would hide a regression)', () => {
    for (const [name, specs] of Object.entries(HANDLES)) expect(specs.length, name).toBeGreaterThan(0)
  })
  for (const [name, specs] of Object.entries(HANDLES)) {
    it(name, () => {
      for (const raw of specs) {
        const spec = resolved(raw)
        const zoomed = place(runtimeDividedBy(1), spec, spec.value, zoomedAt(ZOOM))
        const css = place(runtimeDividedBy(ZOOM), spec, spec.value, null)
        expect(zoomed, raw.fieldId).not.toBeNull()
        expect(css).not.toBeNull()
        // the grip, its anchor, the arc and its arrow head: in the shell's CSS px
        for (const k of ['ax', 'ay', 'tx', 'ty', 'hx', 'hy'] as const) {
          if (css![k] === undefined) continue
          expect(zoomed![k], `${raw.fieldId}.${k}`).toBeCloseTo(css![k]!, 6)
        }
        expect(zoomed!.arc, raw.fieldId).toBe(css!.arc)
        // and not at the raw screen point (the 3840 defect)
        const s = screen({ x: spec.anchor[0], y: spec.anchor[1], z: spec.anchor[2] })
        if (spec.kind === 'linear') expect(Math.hypot(zoomed!.ax - s.x, zoomed!.ay - s.y), raw.fieldId).toBeGreaterThan(100)
      }
    })
  }
})

describe('3840 check: value boxes', () => {

  it('the anchored value box at zoom 1.5 sits where the same screen point lands in CSS px', () => {
    if (!('currentCSSZoom' in HTMLElement.prototype)) Object.defineProperty(HTMLElement.prototype, 'currentCSSZoom', { configurable: true, get: () => 1 })
    const at3840 = boxAt({ x: 900, y: 600 }, ZOOM)
    const css = boxAt({ x: 900 / ZOOM, y: 600 / ZOOM }, 1)
    expect(at3840.left).toBeCloseTo(css.left, 6)
    expect(at3840.top).toBeCloseTo(css.top, 6)
    // centred on the anchor in CSS px (200 wide), not on the raw screen x
    expect(at3840.left).toBeCloseTo(900 / ZOOM - 100, 6)
  })

  it('the sketch surface (labels and every sketch value box) answers in the zoomed host\'s px', () => {
    const canvas = document.createElement('canvas'), container = document.createElement('div')
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(rect(106, 56, 1800, 1350))
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(rect(100, 50, 1800, 1350))
    Object.defineProperty(container, 'currentCSSZoom', { configurable: true, value: ZOOM })
    const surface = createWorkbenchOverlaySurface({
      canvas, container, getLastCursor: () => null,
      getFrame: () => ({ origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 1 }, xDir: { x: 1, y: 0, z: 0 } }),
      runtime: runtimeDividedBy(1) as never,
    })
    const s = screen({ x: 30, y: 45, z: 0 })
    const p = surface.worldToScreen(30, 45)
    expect(p.x).toBeCloseTo((s.x + 6) / ZOOM, 6)
    expect(p.y).toBeCloseTo((s.y + 6) / ZOOM, 6)
  })
})

/** Files that call projectToCanvas without dividing by cssZoomOf, and why that is right. */
const NO_ZOOM_NEEDED: Record<string, string> = {
  'src/components/model3d/inview/InViewHandles.tsx': 'places through place() (placeHandle.ts divides); its own calls are drag maths, screen px per unit against the pointer\'s screen px',
  'src/components/model3d/runtime/useSceneMount.ts': 'adapter: hands the runtime\'s projection on to a host that divides',
  'src/components/model3d/runtime/view/SceneEntries.tsx': 'adapter: the prop AnchoredValueEntry divides',
  'src/ui2/toolpath/DepthArrow.tsx': 'adapter: the CAM viewport as the handle\'s runtime; place() divides (G1)',
  'src/components/model3d/runtime/view/SceneView.tsx': 'adapter: the prop AnchoredValueEntry divides',
  'src/components/model3d/referenceImage/ReferenceImageCalibration.tsx': 'adapter: the prop AnchoredValueEntry divides',
  'src/components/model3d/runtime/useToolSections.ts': 'pointer pick: compares screen px with clientX - rect.left (both screen px)',
  'src/components/model3d/Lab3DView.tsx': 'the 3D lab page: not inside the New UI shell, never zoomed',
  'src/components/model3d/referenceImage/ReferenceImagePlacement.tsx': 'its corner handles are portalled to document.body, outside the zoomed shell (screen px are right there)',
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return name === 'tests' ? [] : sourceFiles(full)
    return /\.(ts|tsx)$/.test(name) ? [full.split(path.sep).join('/')] : []
  })
}

describe('3840 check: every overlay that projects divides by the shell zoom', () => {
  it('each file calling projectToCanvas uses cssZoomOf, or is listed with its reason', () => {
    const offenders: string[] = []
    const calling: string[] = []
    for (const file of sourceFiles('src')) {
      const text = readFileSync(file, 'utf8')
      if (!/\.projectToCanvas\(/.test(text)) continue
      calling.push(file)
      if (/\bcssZoomOf\(/.test(text) || file in NO_ZOOM_NEEDED) continue
      offenders.push(file)
    }
    expect(offenders, 'divide the projected point by cssZoomOf(host) (inview/cssZoom.ts), or list the file in NO_ZOOM_NEEDED with why').toEqual([])
    // the hosts B9 and B11b fixed are still among the callers, still dividing
    for (const host of ['src/components/model3d/inview/placeHandle.ts', 'src/components/model3d/workbench/workbenchOverlaysPort.ts']) expect(calling).toContain(host)
    // and the handles are placed at their host's zoom
    expect(readFileSync('src/components/model3d/inview/InViewHandles.tsx', 'utf8')).toMatch(/place\(runtime, specRef\.current, live\.current, host\)/)
    // a stale entry is a reason nobody checks any more
    expect(Object.keys(NO_ZOOM_NEEDED).filter((f) => !calling.includes(f))).toEqual([])
  })
})

describe('3840 check: ONE zoom mechanism (Architect, #460)', () => {
  it('cssZoomOf is the only zoom read: no second converter, no numeric zoom parameter', () => {
    const offenders: string[] = []
    for (const file of sourceFiles('src')) {
      const text = readFileSync(file, 'utf8')
      // the old width-ratio converter (#450) and any other on-screen / layout width ratio
      if (/\btoLayout\(|getBoundingClientRect\(\)\.width\s*\/\s*\w+\.offsetWidth/.test(text)) offenders.push(file)
    }
    expect(offenders).toEqual([])
    expect(readFileSync('src/components/model3d/inview/placeHandle.ts', 'utf8')).toMatch(/const zoom = cssZoomOf\(overlay\)/)
  })

  it('at zoom 1.5 a grip, the anchored value box and a sketch pattern box each land within 1 px of their geometry', () => {
    const grid = (v: number) => v / ZOOM // a screen px point in the shell's CSS px
    // 1. a grip: the hole pattern spacing arrow's tip (B8), through place() at the host's zoom
    const [spacing] = holePatternHandleSpecs({ ...holeFace, labels: holeLabels, placement: { kind: 'linear', count: 4, spacing: 7.5 } })
    const g = place(runtimeDividedBy(1), spacing, spacing.value, zoomedAt(ZOOM))!
    const tip = spacing.anchor.map((a, i) => a + spacing.dir[i] * spacing.value * (spacing.scale ?? 1))
    const st = screen({ x: tip[0], y: tip[1], z: tip[2] })
    expect(Math.hypot(g.tx - grid(st.x), g.ty - grid(st.y))).toBeLessThan(1)
    // 2. the anchored value box (push/pull): centred on its anchor's CSS x
    if (!('currentCSSZoom' in HTMLElement.prototype)) Object.defineProperty(HTMLElement.prototype, 'currentCSSZoom', { configurable: true, get: () => 1 })
    const box = boxAt({ x: 900, y: 600 }, ZOOM)
    expect(Math.abs(box.left + 100 - grid(900))).toBeLessThan(1)
    // 3. a sketch pattern box (B10 Count beside the last copy): the sketch surface's worldToScreen
    const canvas = document.createElement('canvas'), container = document.createElement('div')
    const r = (x: number, y: number, w: number, h: number) => ({ x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, toJSON: () => ({}) }) as DOMRect
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(r(100, 50, 1800, 1350))
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(r(100, 50, 1800, 1350))
    Object.defineProperty(container, 'currentCSSZoom', { configurable: true, value: ZOOM })
    const surface = createWorkbenchOverlaySurface({
      canvas, container, getLastCursor: () => null,
      getFrame: () => ({ origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 1 }, xDir: { x: 1, y: 0, z: 0 } }),
      runtime: runtimeDividedBy(1) as never,
    })
    const lastCopy = { x: 37.5, y: 12, z: 0 }
    const sp = screen(lastCopy)
    const q = surface.worldToScreen(lastCopy.x, lastCopy.y)
    expect(Math.hypot(q.x - grid(sp.x), q.y - grid(sp.y))).toBeLessThan(1)
  })
})
