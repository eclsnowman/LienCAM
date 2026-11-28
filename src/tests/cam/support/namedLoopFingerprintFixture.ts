// Restore lane: a project for the named-loop fingerprint test. One part with an
// imported layer and a derived section layer, and one operation per hash scope.
import { defaultHeightIntent } from '../../../lib/cam/heightIntent'
import type {
  ImportedGeometry, Layer2D, Loop2D, Operation, Project, ResolvedHeightSnapshotV1, Setup, Tool,
} from '../../../types'
import { smartHeightAuthorityFixture } from '../../helpers/smartHeightAuthorityFixture'

export const SETUP_ID = 'setup-nl'
export const TOOL = { id: 'tool-nl', name: 'Cutter', type: 'flat_end_mill', diameter: 6 } as Tool

export const SNAPSHOT: ResolvedHeightSnapshotV1 = {
  version: 1,
  wcs: { clearance: 10, retract: 8, feed: 6, top: 5, bottom: 0 },
  machine: { clearance: 10, retract: 8, feed: 6, top: 5, bottom: 0 },
  intent: defaultHeightIntent(),
  dependencyIds: [SETUP_ID, 'stock-nl', 'geo-s', TOOL.id],
}

export function square(id: string, layerId: string, x0: number, size = 10): Loop2D {
  return {
    id, name: id, layerId, closed: true, type: 'contour', area: size * size,
    points: [{ x: x0, y: 0 }, { x: x0 + size, y: 0 }, { x: x0 + size, y: size }, { x: x0, y: size }],
  } as Loop2D
}

export function sectionLayer(id: string): Layer2D {
  return { id, name: `Section ${id}`, color: '#00aaff', visible: true, derived: true, frame: 'geometry_local' }
}

function part(): ImportedGeometry {
  return {
    id: 'geo-s', name: 'Solid', filename: 'solid.step', type: 'curves_2d', format: 'dxf', loaded: true,
    stockId: 'stock-nl', color: '#808080',
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: {
      min: { x: 0, y: 0, z: 0 }, max: { x: 30, y: 10, z: 0 },
      size: { x: 30, y: 10, z: 0 }, center: { x: 15, y: 5, z: 0 },
    },
    loops: [square('L1', 'layer-0', 0), square('S1', 'sec-1', 2, 6)],
    layers2d: [{ id: 'layer-0', name: 'Layer 0', color: '#ffffff', visible: true }, sectionLayer('sec-1')],
  } as ImportedGeometry
}

function op(id: string, type: Operation['type'], params: Record<string, unknown>, extra: Record<string, unknown> = {}): Operation {
  return {
    id, name: id, type, enabled: true, status: 'ready', toolId: TOOL.id,
    geometrySelections: [],
    heights: {
      clearanceHeight: 10, clearanceHeightMode: 'absolute', retractHeight: 8, feedHeight: 6,
      topHeight: 5, topHeightMode: 'absolute', bottomHeight: 0, bottomHeightMode: 'absolute',
      heightIntent: defaultHeightIntent(),
    },
    smartHeight: smartHeightAuthorityFixture(type),
    passes: { stepdown: 1, stepover: 1, stockToLeave: 0, finishPasses: 0, springPasses: 0 },
    linking: {
      entryType: 'plunge', rampAngle: 3, rampLength: 5, leadInRadius: 0, leadOutRadius: 0,

    },
    params,
    ...extra,
  } as unknown as Operation
}

/** named: names S1. wide: names nothing. scene: 3D. stock: stock-boundary pocket. rest: reads earlier ops. */
export function fixtureProject(): Project {
  const setup = {
    id: SETUP_ID, name: 'Setup',
    wcs: {
      id: 'wcs-nl', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 }, stockId: 'stock-nl',
    },
    stock: {
      type: 'rectangular', width: 40, height: 20, depth: 5, offsetX: 0, offsetY: 0,
      offsetZTop: 0, offsetZBottom: 0, material: 'aluminum',
    },
    operationFolders: [],
    operations: [
      op('named', 'contour_2d', { geometryId: 'geo-s', loopIds: ['S1'] }),
      op('named-pocket', 'pocket_2d', { geometryId: 'geo-s', loopIds: ['S1'], boundarySource: 'geometry' }),
      op('wide', 'contour_2d', { geometryId: 'geo-s', loopIds: [] }),
      op('scene', 'parallel_3d', { geometryId: '__all__' }),
      op('stock', 'pocket_2d', { geometryId: 'geo-s', loopIds: ['S1'], boundarySource: 'stock' }),
      op('rest', 'contour_2d', { geometryId: 'geo-s', loopIds: ['S1'] }, { dependsOnPredecessors: true }),
    ],
    notes: '',
  } as unknown as Setup
  return {
    id: 'project-nl', name: 'Named loops', version: '1', schemaVersion: 11,
    machine: { id: 'machine-nl', name: 'Machine', rapidRate: 1000 },
    geometry: [part()], geometryFolders: [], setups: [setup],
    stocks: [{ id: 'stock-nl', name: 'Stock', mode: 'derived' }],
    sceneStock: {
      mode: 'auto', autoOffsetXY: 0, autoOffsetZTop: 0, fixedWidth: 40, fixedHeight: 20, fixedDepth: 5, fixedStocks: [],
    },
    toolLibrary: [TOOL],
  } as unknown as Project
}

/** The same project after a later operation derived a second section layer. */
export function withSecondSection(project: Project): Project {
  return {
    ...project,
    geometry: project.geometry.map((g) => ({
      ...g,
      loops: [...(g.loops ?? []), square('S2', 'sec-2', 20, 4)],
      layers2d: [...(g.layers2d ?? []), sectionLayer('sec-2')],
    })),
  }
}
