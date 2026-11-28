// Restore lane (workflow review, multi-op job): an operation that names its loops
// does not read a derived layer (a section of the solid) that holds none of them,
// so a later operation deriving one no longer sends it back to computing. Every
// other input still outdates it, and every wide-scope operation hashes exactly
// what it hashed before (literal fingerprints from the code before this change).

import { describe, expect, it } from 'vitest'

import {
  withGeneratorRevision,
  projectOperationFingerprint,
  reconcileProjectGenerationFreshness,
} from '../../lib/cam/generationFingerprint'
import type { Operation, Project, ToolpathMove } from '../../types'
import { smartHeightPlanFixture } from '../helpers/smartHeightPlanFixture'
import {
  SNAPSHOT, TOOL, fixtureProject, sectionLayer, square, withSecondSection,
} from './support/namedLoopFingerprintFixture'

const fp = (project: Project, id: string, snapshot = SNAPSHOT, tool = TOOL) => {
  const setup = project.setups[0]
  const operation = setup.operations.find((candidate) => candidate.id === id)!
  return projectOperationFingerprint(project, setup, operation, snapshot, tool)
}


// Spec L3 (P1-E1): stock-capable operations now hash earlier enabled operations
// even without recorded stock use.
// Re-pinned (rule 5): #873 (stock history) and #877 (inert linking settings
// removed from the hashed inputs) merged with each other's pins; main has been
// red since c29f358d10. Every value printed by the merged code.
const STOCK_HISTORY = {
  base: {
    named: 'camgen-v4-dc8b662c88275bb8', 'named-pocket': 'camgen-v4-b5957e49c01efff5',
    wide: 'camgen-v4-072504343d03a328', scene: 'camgen-v4-900fe002e3da0e96',
    stock: 'camgen-v4-5d6dab0a6c2fc046', rest: 'camgen-v4-516e9dbb9834518f',
  },
  sec2: {
    named: 'camgen-v4-dc8b662c88275bb8', 'named-pocket': 'camgen-v4-b5957e49c01efff5',
    wide: 'camgen-v4-d0f255ac8a343e30', scene: 'camgen-v4-eca36ceac915908e',
    stock: 'camgen-v4-cf1bf1e2a0b7bc9e', rest: 'camgen-v4-b8e07d535e3950d7',
  },
} as const


const editPart = (project: Project, edit: (g: Project['geometry'][number]) => Project['geometry'][number]): Project =>
  ({ ...project, geometry: project.geometry.map(edit) })
const editSetup = (project: Project, edit: (s: Project['setups'][number]) => Project['setups'][number]): Project =>
  ({ ...project, setups: project.setups.map(edit) })

describe('named-loop operations and derived layers', () => {
  // PR #612 and Pocket link proof deliberately bump planner revisions.
  // These layer-input controls pin the ordered stock history under spec L3.
  it('hashes stock history when no unread derived layer exists', () => {
    const project = fixtureProject()
    for (const [id, value] of Object.entries(STOCK_HISTORY.base)) expect(withGeneratorRevision('contour_2d', 2, () => withGeneratorRevision('pocket_2d', 1, () => withGeneratorRevision('parallel_3d', 2, () => fp(project, id)))), id).toBe(value)
  })

  it('hashes stock history and the second section for wide-scope operations', () => {
    const project = withSecondSection(fixtureProject())
    for (const id of ['wide', 'scene', 'stock', 'rest'] as const) expect(withGeneratorRevision('contour_2d', 2, () => withGeneratorRevision('pocket_2d', 1, () => withGeneratorRevision('parallel_3d', 2, () => fp(project, id)))), id).toBe(STOCK_HISTORY.sec2[id])
  })

  it('a second section leaves a named-loop operation unchanged, and still outdates wide ones', () => {
    const before = fixtureProject()
    const after = withSecondSection(before)
    expect(fp(after, 'named')).toBe(fp(before, 'named'))
    expect(fp(after, 'named-pocket')).toBe(fp(before, 'named-pocket'))
    for (const id of ['wide', 'scene', 'stock', 'rest']) expect(fp(after, id), id).not.toBe(fp(before, id))
  })

  it('is the same string every time', () => {
    const project = withSecondSection(fixtureProject())
    expect(fp(project, 'named')).toBe(fp(withSecondSection(fixtureProject()), 'named'))
  })

  describe('a named-loop operation still outdates when what it cuts changes', () => {
    const base = withSecondSection(fixtureProject())
    const was = fp(base, 'named')
    const cases: Array<[string, () => string]> = [
      ['stock size', () => fp(editSetup(base, (s) => ({ ...s, stock: { ...s.stock, width: 41 } })), 'named')],
      ['stock position', () => fp(editSetup(base, (s) => ({ ...s, stock: { ...s.stock, offsetX: 2 } })), 'named')],
      ['scene stock', () => fp({ ...base, sceneStock: { ...base.sceneStock!, autoOffsetZTop: 1 } }, 'named')],
      ['work origin', () => fp(editSetup(base, (s) => ({ ...s, wcs: { ...s.wcs, origin: { x: 0, y: 0, z: 1 } } })), 'named')],
      ['setup frame', () => fp(editSetup(base, (s) => ({ ...s, wcs: { ...s.wcs, xAxis: { x: 0, y: 1, z: 0 }, yAxis: { x: -1, y: 0, z: 0 } } })), 'named')],
      ['tool', () => fp(base, 'named', SNAPSHOT, { ...TOOL, diameter: 8 })],
      ['model-top height', () => fp(base, 'named', { ...SNAPSHOT, wcs: { ...SNAPSHOT.wcs, top: 4 }, machine: { ...SNAPSHOT.machine, top: 4 } })],
      ['part position', () => fp(editPart(base, (g) => ({ ...g, position: { x: 1, y: 0, z: 0 } })), 'named')],
      ['part rotation', () => fp(editPart(base, (g) => ({ ...g, rotation: { x: 0, y: 0, z: 0.5 } })), 'named')],
      ['its own loop', () => fp(editPart(base, (g) => ({ ...g, loops: g.loops!.map((l) => l.id === 'S1' ? square('S1', 'sec-1', 3, 6) : l) })), 'named')],
      ['its own layer frame', () => fp(editPart(base, (g) => ({ ...g, layers2d: g.layers2d!.map((l) => l.id === 'sec-1' ? { ...l, frame: undefined } : l) })), 'named')],
      ['a loop added to its own layer', () => fp(editPart(base, (g) => ({ ...g, loops: [...g.loops!, square('S1b', 'sec-1', 4, 1)] })), 'named')],
      ['an imported loop (boundary or island)', () => fp(editPart(base, (g) => ({ ...g, loops: [...g.loops!, square('L2', 'layer-0', 12, 2)] })), 'named')],
      ['a section layer on another part', () => fp({ ...base, geometry: [...base.geometry, { ...base.geometry[0], id: 'geo-t', loops: [square('T1', 'sec-t', 0)], layers2d: [sectionLayer('sec-t')] }] }, 'named')],
    ]
    for (const [label, after] of cases) it(label, () => expect(after()).not.toBe(was))
  })
})

describe('saved projects', () => {
  const MOVES: ToolpathMove[] = [
    { type: 'rapid', x: 0, y: 0, z: 10, role: 'rapid' },
    { type: 'feed', x: 1, y: 1, z: 0, feed: 300, role: 'cut' },
  ]
  function savedWith(fingerprint: string): Project {
    const project = withSecondSection(fixtureProject())
    const setup = project.setups[0]
    const operation = setup.operations.find((candidate) => candidate.id === 'named')! as Operation
    Object.assign(operation, { resolvedHeights: SNAPSHOT, toolpathMoves: MOVES, generationFingerprint: fingerprint })
    operation.resolvedHeightPlan = smartHeightPlanFixture(operation, SNAPSHOT)
    setup.operations = [operation]
    return project
  }

  // ADR-0040 (no legacy before 1.0): a saved older-selector stamp is not
  // accepted any more; it regenerates. Only the refusal remains pinned.
  it('a claim that matches neither selector still opens outdated', () => {
    const opened = reconcileProjectGenerationFreshness(savedWith('camgen-v4-0000000000000000'))
    expect(opened.setups[0].operations[0].status).toBe('outdated')
  })
})
