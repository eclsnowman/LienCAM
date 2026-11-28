// WO-3369: the machine's safe Z is not a CAM generation input. No planner reads
// `machine.safeZMachine` (its readers are src/lib/machine, the Control panels and
// the post header, which reads it live at post time). Hashing it made the
// WO-3353 sample safe Z (-5), added when a shipped sample opens, mark every saved
// toolpath "needs recalculating".

import { describe, expect, it } from 'vitest'

import {
  CAM_GENERATION_CONTRACT_VERSION,
  operationGenerationIsCurrent,
  projectOperationFingerprint,
  reconcileProjectGenerationFreshness,
} from '../../lib/cam/generationFingerprint'
import { defaultHeightIntent } from '../../lib/cam/heightIntent'
import type {
  ImportedGeometry,
  MachineConfig,
  Operation,
  Project,
  ResolvedHeightSnapshotV1,
  Setup,
  Tool,
  ToolpathMove,
} from '../../types'
import { smartHeightAuthorityFixture } from '../helpers/smartHeightAuthorityFixture'
import { smartHeightPlanFixture } from '../helpers/smartHeightPlanFixture'

const SETUP_ID = 'setup-wo3369'
const TOOL = { id: 'tool-wo3369', name: 'WO-3369 cutter', type: 'flat_end_mill', diameter: 6 } as Tool

const SNAPSHOT: ResolvedHeightSnapshotV1 = {
  version: 1,
  wcs: { clearance: 10, retract: 8, feed: 6, top: 5, bottom: 0 },
  machine: { clearance: 10, retract: 8, feed: 6, top: 5, bottom: 0 },
  intent: defaultHeightIntent(),
  dependencyIds: [SETUP_ID, 'stock-wo3369', 'geo-a', TOOL.id],
}

const MOVES: ToolpathMove[] = [
  { type: 'rapid', x: 0, y: 0, z: 10, role: 'rapid' },
  { type: 'feed', x: 1, y: 1, z: 0, feed: 300, role: 'cut' },
]

const PART = {
  id: 'geo-a',
  name: 'Part A',
  filename: 'a.dxf',
  type: 'curves_2d',
  format: 'dxf',
  loaded: true,
  stockId: 'stock-wo3369',
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0 },
  boundingBox: {
    min: { x: 0, y: 0, z: 0 },
    max: { x: 10, y: 10, z: 0 },
    size: { x: 10, y: 10, z: 0 },
    center: { x: 5, y: 5, z: 0 },
  },
  loops: [{
    id: 'loop-a',
    points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }],
    closed: true,
    type: 'contour',
    layerId: 'layer-0',
    area: 100,
  }],
  layers2d: [{ id: 'layer-0', name: 'Layer 0', color: '#ffffff', visible: true }],
} as unknown as ImportedGeometry

function makeOperation(): Operation {
  const operation = {
    id: 'op-contour',
    name: 'Contour',
    type: 'contour_2d',
    enabled: true,
    status: 'ready',
    toolId: TOOL.id,
    geometrySelections: ['geo-a'],
    heights: {
      clearanceHeight: 10,
      clearanceHeightMode: 'absolute',
      retractHeight: 8,
      feedHeight: 6,
      topHeight: 5,
      topHeightMode: 'absolute',
      bottomHeight: 0,
      bottomHeightMode: 'absolute',
      heightIntent: defaultHeightIntent(),
    },
    smartHeight: smartHeightAuthorityFixture('contour_2d'),
    resolvedHeights: SNAPSHOT,
    passes: { stepdown: 1, stepover: 1, stockToLeave: 0, finishPasses: 0, springPasses: 0 },
    linking: {
      entryType: 'plunge',
      rampAngle: 3,
      rampLength: 5,
      leadInRadius: 0,
      leadOutRadius: 0,
    },
    params: { geometryId: 'geo-a' },
    toolpathMoves: MOVES,
  } as unknown as Operation
  operation.resolvedHeightPlan = smartHeightPlanFixture(operation, SNAPSHOT)
  return operation
}

/** A generated project whose operation is stamped against `machine`. */
function stampedProject(machine: MachineConfig): Project {
  const setup = {
    id: SETUP_ID,
    name: 'WO-3369 setup',
    wcs: {
      id: 'wcs-wo3369',
      label: 'G54',
      fixtureOffset: 54,
      origin: { x: 0, y: 0, z: 0 },
      xAxis: { x: 1, y: 0, z: 0 },
      yAxis: { x: 0, y: 1, z: 0 },
      zAxis: { x: 0, y: 0, z: 1 },
      stockId: 'stock-wo3369',
    },
    stock: {
      type: 'rectangular', width: 40, height: 20, depth: 5,
      offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: 'aluminum',
    },
    operationFolders: [],
    operations: [makeOperation()],
    notes: '',
  } as unknown as Setup
  const project = {
    id: 'project-wo3369',
    name: 'WO-3369 project',
    version: '1',
    schemaVersion: 11,
    machine,
    geometry: [PART],
    setups: [setup],
    stocks: [{ id: 'stock-wo3369', name: 'Stock', mode: 'derived' }],
    sceneStock: {
      mode: 'auto', autoOffsetXY: 0, autoOffsetZTop: 0,
      fixedWidth: 40, fixedHeight: 20, fixedDepth: 5, fixedStocks: [],
    },
    toolLibrary: [TOOL],
  } as unknown as Project
  const operation = setup.operations[0]
  operation.generationFingerprint = projectOperationFingerprint(project, setup, operation, SNAPSHOT)
  return project
}

const MACHINE = { id: 'machine-wo3369', name: 'Machine', rapidRate: 1000 } as MachineConfig

function withSafeZ(project: Project, safeZMachine: number | null | undefined): Project {
  const { safeZMachine: _old, ...rest } = project.machine
  return {
    ...project,
    machine: safeZMachine === undefined ? rest as MachineConfig : { ...rest, safeZMachine } as MachineConfig,
  }
}

function fingerprintOf(project: Project): string {
  const setup = project.setups[0]
  return projectOperationFingerprint(project, setup, setup.operations[0], SNAPSHOT)
}

describe('WO-3369: the machine safe Z is not a CAM generation input', () => {
  it('the same project fingerprints identically with safe Z unset, null, -5 and -20', () => {
    const project = stampedProject(MACHINE)
    const prints = [undefined, null, -5, -20].map((z) => fingerprintOf(withSafeZ(project, z)))
    expect(prints[0]).toMatch(new RegExp(`^camgen-v${CAM_GENERATION_CONTRACT_VERSION}-`))
    expect(new Set(prints).size).toBe(1)
  })

  it('a toolpath saved without a safe Z stays ready when open adds the sample safe Z (-5)', () => {
    const saved = stampedProject(MACHINE)
    const opened = withSafeZ(saved, -5)
    const setup = opened.setups[0]
    expect(operationGenerationIsCurrent(opened, setup, setup.operations[0])).toBe(true)
    const reconciled = reconcileProjectGenerationFreshness(opened)
    expect(reconciled).toBe(opened)
    expect(reconciled.setups[0].operations[0].status).toBe('ready')
  })

  it('editing the safe Z on a generated project leaves its toolpaths current', () => {
    const project = stampedProject({ ...MACHINE, safeZMachine: -20 } as MachineConfig)
    const edited = withSafeZ(project, -5)
    const setup = edited.setups[0]
    expect(operationGenerationIsCurrent(edited, setup, setup.operations[0])).toBe(true)
  })

  it('a machine input CAM does read (rapid rate, for cut time) still outdates the toolpath', () => {
    const project = stampedProject(MACHINE)
    const faster = { ...project, machine: { ...project.machine, rapidRate: 5000 } }
    const setup = faster.setups[0]
    expect(fingerprintOf(faster)).not.toBe(fingerprintOf(project))
    expect(operationGenerationIsCurrent(faster, setup, setup.operations[0])).toBe(false)
  })
})

