// @vitest-environment jsdom
//
// WO-3351: STL / 3MF export at a quality the operator chooses. A 200 x 100 x 20
// plate with a 3 mm through hole on the real kernel:
//  - Standard is the display tessellation: the same bytes the export wrote
//    before this order (the old path tessellated at DISPLAY_TESS_QUALITY and
//    composed that, reproduced here independently);
//  - Fine and Finest put strictly more sides on the hole, and the size shown
//    before saving is the size written;
//  - every quality's STL is watertight and manifold when read back.
// The page-level case drives the real hooks (window.__solidsWorkbenchHooks)
// the Export window calls.
import { createHash } from 'node:crypto'
import { createElement } from 'react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createLocalGeomService, type GeomClient } from '../../geom'
import type { BodyHandle } from '../../geom/geom-service'
import { DISPLAY_TESS_QUALITY } from '../../viewport3d/tessQuality'
import { importStl } from '../../mesh/stl'
import { weldMesh } from '../../mesh/recognition/topology'
import {
  composeWorkbenchStl, EXPORT_CHORD_FLOOR_MM, exportSizeOf, exportTessQuality, MESH_EXPORT_QUALITIES,
  tessellateBodiesForExport, type MeshExportQuality,
} from '../../components/model3d/modelStlExport'
import { SolidsWorkbenchPage, type SolidsWorkbenchHooks } from '../../components/model3d'
import { ExportModal } from '../../components/modals/ExportModal'
import { openExportWindow } from '../../lib/exportCenter'
import { useCamStore } from '../../store'
import { fakeCreateSceneRuntime } from './fakeSceneRuntime'
import { mintRectangleSketch } from './mintRectangleSketch'
import { waitForLoadedModel3d as waitFor } from './loadTolerantWaitFor'

const sha = (bytes: ArrayBuffer) => createHash('sha256').update(new Uint8Array(bytes)).digest('hex')

/** Distinct angular positions of mesh vertices on the hole wall (r = 1.5 about
 *  (100, 50)) at the top face, read from the exported STL bytes themselves. */
function holeSides(stl: ArrayBuffer): number {
  const { mesh } = importStl(stl)
  const angles = new Set<number>()
  for (let i = 0; i < mesh.positions.length; i += 3) {
    const dx = mesh.positions[i] - 100
    const dy = mesh.positions[i + 1] - 50
    if (Math.abs(Math.hypot(dx, dy) - 1.5) > 0.01 || Math.abs(mesh.positions[i + 2] - 20) > 1e-3) continue
    angles.add(Math.round(Math.atan2(dy, dx) * 1e4))
  }
  return angles.size
}

describe('WO-3351 export quality: chord tolerance', () => {
  it('Standard is the display tier; Fine/Finest are size-relative, floored at 1 micron, never coarser than Standard', () => {
    expect(exportTessQuality('standard', 224)).toBe(DISPLAY_TESS_QUALITY)
    expect(exportTessQuality('fine', 224).deflection).toBeCloseTo(224 * 5e-5, 12)
    expect(exportTessQuality('finest', 224).deflection).toBeCloseTo(224 * 1e-5, 12)
    expect(exportTessQuality('finest', 10).deflection).toBe(EXPORT_CHORD_FLOOR_MM)
    expect(EXPORT_CHORD_FLOOR_MM).toBe(0.001)
    expect(exportTessQuality('fine', 50_000).deflection).toBe(DISPLAY_TESS_QUALITY.deflection)
    expect(exportTessQuality('fine', Number.NaN).deflection).toBe(EXPORT_CHORD_FLOOR_MM)
    expect(exportTessQuality('fine', 224).angularDeflection).toBe(0.2)
    expect(exportTessQuality('finest', 224).angularDeflection).toBe(0.1)
    expect(exportTessQuality('fine', 224).angularDeflection!).toBeLessThan(DISPLAY_TESS_QUALITY.angularDeflection!)
  })
})

describe('WO-3351 export quality: 200 x 100 x 20 plate, 3 mm hole, real kernel', () => {
  let g: GeomClient
  let body: BodyHandle
  const files = new Map<MeshExportQuality, { bytes: ArrayBuffer; size: { triangleCount: number; stlBytes: number } }>()

  beforeAll(async () => {
    g = createLocalGeomService()
    await g.init()
    const box = await g.makeBox('F1', { x: 200, y: 100, z: 20 })
    const hole = await g.makeHole({
      featureId: 'H1', body: box.body!, face: 'F1:BOX:zMax', points: [{ x: 100, y: 50, z: 20 }],
      style: { kind: 'simple', diameter: 3 }, depth: { kind: 'throughAll' },
    })
    expect(hole.ok).toBe(true)
    body = hole.body!
    for (const quality of MESH_EXPORT_QUALITIES) {
      const inputs = await tessellateBodiesForExport(g, [{ featureId: 'H1', handle: body }], quality)
      files.set(quality, { bytes: composeWorkbenchStl(inputs).bytes, size: exportSizeOf(inputs) })
    }
  }, 120_000)

  it('Standard writes the same file as the pre-WO-3351 export (display tessellation)', async () => {
    const before = composeWorkbenchStl([{ featureId: 'H1', tess: await g.tessellate(body, DISPLAY_TESS_QUALITY) }]).bytes
    expect(sha(files.get('standard')!.bytes)).toBe(sha(before))
  })

  it('Fine and Finest put strictly more sides on the 3 mm hole than Standard', () => {
    const sides = Object.fromEntries(MESH_EXPORT_QUALITIES.map((q) => [q, holeSides(files.get(q)!.bytes)]))
    console.log('WO-3351 hole sides', JSON.stringify(sides), 'triangles',
      JSON.stringify(Object.fromEntries(MESH_EXPORT_QUALITIES.map((q) => [q, files.get(q)!.size.triangleCount]))))
    expect(sides.standard).toBeGreaterThanOrEqual(8)
    // "visibly more": at least half again at Fine, double at Finest
    expect(sides.fine).toBeGreaterThanOrEqual(sides.standard * 1.5)
    expect(sides.finest).toBeGreaterThanOrEqual(sides.fine * 1.5)
    expect(files.get('finest')!.size.triangleCount).toBeGreaterThan(files.get('standard')!.size.triangleCount)
  })

  it('the size shown before saving is the size written', () => {
    for (const quality of MESH_EXPORT_QUALITIES) {
      const { bytes, size } = files.get(quality)!
      expect(size.stlBytes).toBe(bytes.byteLength)
      expect(new DataView(bytes).getUint32(80, true)).toBe(size.triangleCount)
    }
  })

  it('every quality reads back watertight and manifold', () => {
    // STL carries no shared vertices: weld by exact coordinate (as a slicer
    // does), then every edge must join exactly two facets.
    for (const quality of MESH_EXPORT_QUALITIES) {
      const welded = weldMesh(importStl(files.get(quality)!.bytes).mesh)
      const open = welded.edges.filter((e) => e.facets.length === 1).length
      const nonManifold = welded.edges.filter((e) => e.facets.length > 2).length
      expect({ quality, open, nonManifold }).toEqual({ quality, open: 0, nonManifold: 0 })
    }
  })

  it('a Fine/Finest export leaves the live body at display quality (Model view and later Standard unchanged)', async () => {
    const display = composeWorkbenchStl([{ featureId: 'H1', tess: await g.tessellate(body, DISPLAY_TESS_QUALITY) }]).bytes
    expect(sha(display)).toBe(sha(files.get('standard')!.bytes))
    expect(sha(display)).not.toBe(sha(files.get('finest')!.bytes))
  })
})

describe('WO-3351 export quality through the workbench hooks', () => {
  afterEach(cleanup)

  function hooks(): SolidsWorkbenchHooks {
    if (!window.__solidsWorkbenchHooks) throw new Error('workbench not ready')
    return window.__solidsWorkbenchHooks
  }

  async function extrudedBox(): Promise<void> {
    await waitFor(() => expect(screen.getByTestId('solids-workbench-status').textContent).toMatch(/ready/i), { timeout: 20_000 })
    await mintRectangleSketch({ id: 'SK1', width: 40, height: 20, offset: 10 })
    await waitFor(() => expect(screen.getByTestId('feature-row-SK1')).toBeTruthy())
    fireEvent.click(screen.getByTestId('workbench-extrude'))
    await waitFor(() => expect(screen.getByTestId('extrude-profile-select')).toBeTruthy())
    fireEvent.change(screen.getByTestId('extrude-profile-select'), { target: { value: 'SK1' } })
    const input = screen.getByTestId('extrude-distance').querySelector('input')!
    fireEvent.change(input, { target: { value: '10' } })
    fireEvent.blur(input)
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    await waitFor(() => expect(hooks().getBodyHandle('F1')).toBeDefined(), { timeout: 20_000 })
  }

  it('default and Standard keep the old bytes for STL and 3MF; Fine is offered for both and its size is reported', async () => {
    render(createElement(SolidsWorkbenchPage, { createClient: createLocalGeomService, createSceneRuntime: fakeCreateSceneRuntime }))
    await extrudedBox()

    const old = composeWorkbenchStl([{ featureId: 'F1', tess: await hooks().client.tessellate(hooks().getBodyHandle('F1')!, DISPLAY_TESS_QUALITY) }]).bytes
    expect(sha(await hooks().exportStl(['F1']))).toBe(sha(old))
    expect(sha(await hooks().exportStl(['F1'], 'standard'))).toBe(sha(old))
    expect(sha(await hooks().export3mf(['F1'], 'standard'))).toBe(sha(await hooks().export3mf(['F1'])))
    const fine = await hooks().exportStl(['F1'], 'fine')
    expect((await hooks().exportMeshSize(['F1'], 'fine')).stlBytes).toBe(fine.byteLength)
    expect((await hooks().exportMeshSize(['F1'], 'standard')).stlBytes).toBe(old.byteLength)
    expect((await hooks().export3mf(['F1'], 'finest')).byteLength).toBeGreaterThan(0)
  }, 60_000)

  // The window itself: the operator picks STL, sees Quality and the size, picks
  // Finest, and Save writes the Finest file. A box has no curved face, so every
  // quality meshes it alike (12 triangles); that the choice reaches the writer
  // is read from the hook calls, and that Finest is finer is the plate test above.
  it('the Export window offers Quality for STL/3MF only, shows the size before saving, and saves at the chosen quality', async () => {
    render(createElement(SolidsWorkbenchPage, { createClient: createLocalGeomService, createSceneRuntime: fakeCreateSceneRuntime }))
    render(createElement(ExportModal))
    await extrudedBox()
    const pick = (listbox: string, value: string) => {
      fireEvent.click(screen.getByTestId(listbox))
      fireEvent.click(screen.getByTestId(`${listbox}-option-${value}`))
    }
    const readout = (rowId: string) => screen.getByTestId(`export-size-${rowId}`).textContent ?? ''
    const expected = async (quality: MeshExportQuality) => {
      const size = await hooks().exportMeshSize(['F1'], quality)
      return `${size.triangleCount.toLocaleString('en-US')} triangles, ${(size.stlBytes / 1024).toFixed(1)} KB`
    }

    // The rows bind the writer when the window collects them.
    const writes = vi.spyOn(hooks(), 'exportStl')
    act(() => { openExportWindow('model') })
    // STEP (the default) is exact geometry: no quality choice.
    expect(screen.queryByTestId('export-quality-row-model')).toBeNull()
    pick('export-format-model', 'stl')
    expect(screen.getByTestId('export-quality-model').textContent).toMatch(/Standard/)
    fireEvent.click(screen.getByTestId('export-quality-model'))
    expect(Array.from(screen.getByRole('listbox').querySelectorAll('[role="option"]'), (o) => o.textContent))
      .toEqual(['Standard', 'Fine', 'Finest'])
    fireEvent.click(screen.getByTestId('export-quality-model-option-standard'))
    const standardText = await expected('standard')
    await waitFor(() => expect(readout('model')).toBe(standardText))
    const sizeCalls = vi.spyOn(hooks(), 'exportMeshSize')
    pick('export-quality-model', 'finest')
    await waitFor(() => expect(sizeCalls).toHaveBeenCalledWith(['F1'], 'finest'))
    sizeCalls.mockRestore()
    const finestText = await expected('finest')
    await waitFor(() => expect(readout('model')).toBe(finestText))
    // 3MF keeps the choice and shows the format-neutral triangle count.
    pick('export-format-model', '3mf')
    expect(screen.getByTestId('export-quality-model').textContent).toMatch(/Finest/)
    await waitFor(() => expect(readout('model')).toBe(finestText.split(',')[0]))
    pick('export-format-model', 'stl')

    const savedCreate = URL.createObjectURL
    const savedRevoke = URL.revokeObjectURL
    let blob: Blob | undefined
    URL.createObjectURL = (value: Blob | MediaSource) => { blob = value as Blob; return 'blob:wo3351' }
    URL.revokeObjectURL = () => {}
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    try {
      fireEvent.click(screen.getByTestId('export-save-model'))
      await waitFor(() => expect(blob).toBeDefined())
      expect(writes.mock.calls).toEqual([[['F1'], 'finest']])
      writes.mockRestore()
      const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result as ArrayBuffer)
        reader.onerror = () => reject(reader.error)
        reader.readAsArrayBuffer(blob!)
      })
      expect(sha(bytes)).toBe(sha(await hooks().exportStl(['F1'], 'finest')))
    } finally {
      writes.mockRestore()
      URL.createObjectURL = savedCreate
      URL.revokeObjectURL = savedRevoke
      click.mockRestore()
    }

    // The per-body row offers the same choice for its STL.
    pick('export-format-model-body:F1', 'stl')
    expect(screen.getByTestId('export-quality-model-body:F1').textContent).toMatch(/Standard/)
    await waitFor(() => expect(readout('model-body:F1')).toBe(standardText))
    act(() => { useCamStore.getState().closeModal() })
  }, 90_000)

  // Design tree (11-01): the Document group's Mesh tolerance is every row's quality until the row
  // picks its own.
  it("the document's mesh tolerance is the Export window's starting quality", async () => {
    const before = useCamStore.getState().project
    act(() => { useCamStore.setState((s) => ({ project: { ...s.project, designSettings: { meshTolerance: 'fine' } } })) })
    try {
      render(createElement(SolidsWorkbenchPage, { createClient: createLocalGeomService, createSceneRuntime: fakeCreateSceneRuntime }))
      render(createElement(ExportModal))
      await extrudedBox()
      act(() => { openExportWindow('model') })
      fireEvent.click(screen.getByTestId('export-format-model'))
      fireEvent.click(screen.getByTestId('export-format-model-option-stl'))
      expect(screen.getByTestId('export-quality-model').textContent).toMatch(/Fine/)
      act(() => { useCamStore.getState().closeModal() })
    } finally {
      act(() => { useCamStore.setState({ project: before }) })
    }
  }, 90_000)
})
