import type { GeometrySnapshot } from '../../../geom'
import type { FeatureVerdict } from '../../../geom/geom-service'
import type { ImportedGeometry, Operation, Setup, Tool } from '../../../types'
import { deriveModelBodyBoreTarget } from '../../../lib/cam/modelBodyDerive'
import { buildDrillBoreAuthoringIntent } from '../../../lib/cam/smartHeights/drillBoreAuthoring'

export const placement = { modelItemId: 'legacy', stockId: 'stock', position: { x: 30, y: 20, z: 2 }, rotation: { x: 0, y: 0, z: 90 } }
export const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 80, z: 20 }, size: { x: 100, y: 80, z: 20 }, center: { x: 50, y: 40, z: 10 } }
export const stock = { id: 'stock', name: 'Stock', mode: 'explicit', bounds: box, position: { x: 0, y: 0, z: 0 } }
export const tool = { id: 'endmill', name: 'Endmill 3', type: 'flat_end_mill', diameter: 3, fluteLength: 30, shankDiameter: 3, overallLength: 60, numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '', feedsAndSpeeds: { default: { rpm: 8000, feedRate: 300, plungeRate: 120, depthOfCut: 2, stepover: 1 } } } as Tool
export function geometry(): ImportedGeometry {
  return { id: 'modelbody:F1', name: 'Two holes', filename: '', type: 'model', format: 'model', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, boundingBox: box, stockId: 'stock', stockIdLocked: true, modelItemId: 'legacy',
    modelBody: { ref: { bodyId: 'F1', stableIds: ['wall-a', 'wall-b'], version: 1 }, display: { positions: [], normals: [], indices: [], edgePositions: [], edgeOffsets: [], bbox: { min: [0, 0, 0], max: [40, 30, 10] } } },
  } as unknown as ImportedGeometry
}
export function verdicts(bottom = 4): FeatureVerdict[] {
  return [
    { featureKey: 'hole:10:12:10:0:0:1:4', featureClass: 'blindHole', removable: true, effect: 'add', faceIds: ['wall-a'], neighbourIds: [], params: { diameter: 8, depth: 10 - bottom, axisX: 0, axisY: 0, axisZ: 1, centerX: 10, centerY: 12, centerZ: 10 } },
    { featureKey: 'hole:22:8:8:0:0:1:6', featureClass: 'throughHole', removable: true, effect: 'add', faceIds: ['wall-b'], neighbourIds: [], params: { diameter: 12, depth: 8, axisX: 0, axisY: 0, axisZ: 1, centerX: 22, centerY: 8, centerZ: 8 } },
  ]
}
export const snapshots: Record<string, GeometrySnapshot> = {
  'wall-a': { type: 'cylinder', centroid: [10, 12, 7], normal: [1, 0, 0], area: 48 * Math.PI, axis: [0, 0, 1], axisPoint: [10, 12, 0], radius: 4 },
  'wall-b': { type: 'cylinder', centroid: [22, 8, 4], normal: [1, 0, 0], area: 96 * Math.PI, axis: [0, 0, 1], axisPoint: [22, 8, 0], radius: 6 },
}
export function operation(geo = geometry(), faces = ['wall-a', 'wall-b']): Operation {
  const targets = faces.map(face => deriveModelBodyBoreTarget(geo, [placement], face, snapshots[face], verdicts()))
  const loops = targets.map(t => t.loop)
  const authoring = { ...geo, loops, layers2d: [{ id: loops[0].layerId, name: 'Bores', color: '#fff', visible: true, cylinders: targets.map(t => t.cylinder) }] }
  const safety = { clearance: { reference: 'wcs_plane', offset: 30, provenance: 'user' }, retract: { reference: 'wcs_plane', offset: 25, provenance: 'user' }, feed: { reference: 'wcs_plane', offset: 22, provenance: 'user' } } as const
  return { id: 'bore', name: 'Bore', type: 'bore', enabled: true, status: 'pending', toolId: tool.id,
    geometrySelections: loops.map(l => l.id), modelReferences: [{ modelItemId: 'legacy', bodyId: 'F1', stableIds: faces, role: 'bore-target', boreFeatures: targets.map((t, i) => ({ featureId: `fixture:${i}`, sourceKey: t.target.featureKey, faceStableId: faces[i], loopId: t.loop.id, sourceVersion: 1, sourceFingerprint: t.cylinder.sourceIdentity!.sourceFingerprint })) }],
    smartHeight: { kind: 'smart_v2', intent: buildDrillBoreAuthoringIntent({ operationType: 'bore', setupId: 'setup', safetyIntent: safety, geometries: [authoring], selectedLoopIds: loops.map(l => l.id), draft: { mode: 'detected_features', explicitStartWcsMm: 0, explicitEndWcsMm: -5 } }) },
    heights: { clearanceHeight: 30, clearanceHeightMode: 'absolute', retractHeight: 25, feedHeight: 22, topHeight: 20, topHeightMode: 'absolute', bottomHeight: 0, bottomHeightMode: 'absolute' },
    passes: { stepdown: 2, stepover: 1, stockToLeave: 0, floorStockToLeave: 0, finishPasses: 1, springPasses: 0 },
    linking: { entryType: 'plunge', rampAngle: 0, rampLength: 0, leadInRadius: 0, leadOutRadius: 0, },
    params: { geometryId: geo.id, loopIds: loops.map(l => l.id), direction: 'climb', sortStrategy: 'none', geometrySource: 'cylinder', perBoreDepth: true },
  } as unknown as Operation
}
export function setup(operations: Operation[] = []): Setup {
  return { id: 'setup', name: 'Setup', wcs: { id: 'wcs', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 }, xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 }, stockId: 'stock' }, stock: { type: 'rectangular', width: 100, height: 80, depth: 20, offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: 'aluminum' }, operations, notes: '' } as Setup
}
