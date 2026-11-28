// ADR-0017: classify features in the setup's machining frame, without writing
// another Placement onto the source model. Strategies continue to plan in XY.
import type { BoundingBox, Project, Setup, ToolpathMove, Vec3, WCS, WorkholdingPose } from '../../types'
import { invertRigidMat4, mat4ToPose, multiplyMat4, poseToMat4, transformPoint, translationMat4, type Mat4 } from '../workholding/pose'
import { sampleArcMovesForLinearConsumers } from './toolpathArcSampling'

export function setupNeedsMachiningFrame(wcs: WCS): boolean {
  return Math.abs(wcs.zAxis.x) > 1e-8 || Math.abs(wcs.zAxis.y) > 1e-8 || Math.abs(wcs.zAxis.z - 1) > 1e-8
}

/** Keep the origin numerically fixed: existing height intent is relative to
 * this origin. Only the basis changes at the planner boundary. */
export function setupPlanningToWorld(wcs: WCS): Mat4 {
  const { xAxis: x, yAxis: y, zAxis: z, origin: o } = wcs
  const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z
  const cross = { x: x.y * y.z - x.z * y.y, y: x.z * y.x - x.x * y.z, z: x.x * y.y - x.y * y.x }
  if (![x, y, z, o].every(v => [v.x, v.y, v.z].every(Number.isFinite)) ||
      [dot(x, x) - 1, dot(y, y) - 1, dot(z, z) - 1, dot(x, y), dot(x, z), dot(y, z),
        cross.x - z.x, cross.y - z.y, cross.z - z.z].some(v => Math.abs(v) > 1e-6)) {
    throw new Error('The setup machining axes must form a right-handed orthonormal frame.')
  }
  return multiplyMat4([
    x.x, x.y, x.z, 0, y.x, y.y, y.z, 0, z.x, z.y, z.z, 0, o.x, o.y, o.z, 1,
  ], translationMat4({ x: -o.x, y: -o.y, z: -o.z }))
}

function mapPose(matrix: Mat4, pose: WorkholdingPose): WorkholdingPose {
  return mat4ToPose(multiplyMat4(matrix, poseToMat4(pose)))
}

function mapBox(matrix: Mat4, box: { min: Vec3; max: Vec3 }): BoundingBox {
  const points: Vec3[] = []
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
    points.push(transformPoint(matrix, { x, y, z }))
  }
  const min = { x: Math.min(...points.map(p => p.x)), y: Math.min(...points.map(p => p.y)), z: Math.min(...points.map(p => p.z)) }
  const max = { x: Math.max(...points.map(p => p.x)), y: Math.max(...points.map(p => p.y)), z: Math.max(...points.map(p => p.z)) }
  return { min, max, size: { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z },
    center: { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 } }
}

const sourceProjects = new WeakMap<Project, Project>()
const planningProjects = new WeakMap<Project, Map<string, Project>>()

/** Fingerprints describe the authored inputs, including WCS axes, rather than
 * this transient coordinate conversion. Never serialize a planning project. */
export function authoredMachiningProject(project: Project): Project {
  return sourceProjects.get(project) ?? project
}

export function stateInSetupMachiningFrame<T extends { project: Project }>(state: T, setupId: string): T {
  const project = projectInSetupMachiningFrame(state.project, setupId)
  return project === state.project ? state : { ...state, project }
}

export function setupMovesFromPlanning(moves: ToolpathMove[], project: Project, setupId: string): ToolpathMove[] {
  const setup = authoredMachiningProject(project).setups.find(s => s.id === setupId)
  return setup ? setupMovesInWorld(moves, setup) : moves
}

/** Read-only view for all geometry, stock, heights and obstacle queries in one
 * compute. Rotated stock boxes are conservative envelopes (extra air, never
 * less clearance); material removed in another setup is not modelled. */
export function projectInSetupMachiningFrame(project: Project, setupId: string): Project {
  if (sourceProjects.has(project)) return project
  const setup = project.setups.find(s => s.id === setupId)
  if (!setup || !setupNeedsMachiningFrame(setup.wcs)) return project
  let cached = planningProjects.get(project)
  if (!cached) { cached = new Map(); planningProjects.set(project, cached) }
  const found = cached.get(setupId)
  if (found) return found
  const matrix = invertRigidMat4(setupPlanningToWorld(setup.wcs))
  const fixedStocks = project.sceneStock.fixedStocks.map(stock => {
    const box = mapBox(matrix, { min: stock.position,
      max: { x: stock.position.x + stock.width, y: stock.position.y + stock.height, z: stock.position.z + stock.depth } })
    return { ...stock, position: box.min, width: box.size.x, height: box.size.y, depth: box.size.z }
  })
  const result: Project = {
    ...project,
    geometry: project.geometry.map(geo => geo.format === 'model' ? geo : { ...geo, ...mapPose(matrix, geo) }),
    modelItemPlacements: project.modelItemPlacements?.map(p => ({ ...p, ...mapPose(matrix, p) })),
    stocks: project.stocks?.map(stock => {
      const box = stock.mode === 'derived' ? stock.bounds : {
        min: stock.position,
        max: { x: stock.position.x + stock.bounds.size.x, y: stock.position.y + stock.bounds.size.y, z: stock.position.z + stock.bounds.size.z },
      }
      const bounds = mapBox(matrix, box)
      return { ...stock, mode: 'explicit', position: bounds.min, bounds }
    }),
    sceneStock: { ...project.sceneStock, fixedStocks },
    workholding: project.workholding && { ...project.workholding,
      instances: project.workholding.instances.map(i => ({ ...i, worldPose: mapPose(matrix, i.worldPose) })) },
    // Earlier material is read from earlier operations of this setup only, mapped
    // into its frame here. Other setups' world-frame moves are left out of the
    // view so no reader can take them as setup-frame moves.
    setups: project.setups.map(s => s.id !== setupId ? { ...s,
      operations: s.operations.map(op => op.toolpathMoves ? { ...op, toolpathMoves: undefined } : op),
    } : { ...s,
      wcs: { ...s.wcs, xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } },
      operations: s.operations.map(op => ({ ...op, toolpathMoves: op.toolpathMoves && mapWorldMoves(op.toolpathMoves, matrix) })),
    }),
  }
  sourceProjects.set(result, project)
  cached.set(setupId, result)
  return result
}

function mapWorldMoves(moves: readonly ToolpathMove[], matrix: Mat4): ToolpathMove[] {
  // Arbitrary planes have no arcPlane enum. Use the existing curve sampler at
  // preview precision; preserve the planner's original arcs for normal setups.
  return sampleArcMovesForLinearConsumers(moves, { maxChordMm: 0.1, maxAngleDeg: 1, maxSegmentsPerArc: 65536 })
    .map(move => ({ ...move, ...transformPoint(matrix, move) }))
}

export function setupMovesInWorld(moves: ToolpathMove[], setup: Setup): ToolpathMove[] {
  return setupNeedsMachiningFrame(setup.wcs) ? mapWorldMoves(moves, setupPlanningToWorld(setup.wcs)) : moves
}
