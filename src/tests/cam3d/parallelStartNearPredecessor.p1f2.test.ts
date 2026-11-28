// P1-F2 (spec F2): parallel finishing starts near where the previous enabled
// operation left the tool. The store reads that end point only while earlier
// stock is replayed, which marks the operation dependsOnPredecessors, so its
// generation fingerprint already carries the ordered enabled predecessors.
// Reordering, disabling or editing the previous operation must outdate it.

import { describe, expect, it } from 'vitest'

import { projectOperationFingerprint } from '../../lib/cam/generationFingerprint'
import type { Operation, Project } from '../../types'
import { SNAPSHOT, TOOL, fixtureProject } from '../cam/support/namedLoopFingerprintFixture'

const FINISH = 'scene'

function withOperations(project: Project, edit: (ops: Operation[]) => Operation[]): Project {
  return { ...project, setups: project.setups.map((setup) => ({ ...setup, operations: edit([...setup.operations]) })) }
}

function base(): Project {
  // Only the finish and the three operations before it; the finish reads earlier stock.
  return withOperations(fixtureProject(), (ops) => ops.slice(0, 4).map((op) =>
    op.id === FINISH ? ({ ...op, dependsOnPredecessors: true } as Operation) : op))
}

const fp = (project: Project) => {
  const setup = project.setups[0]
  return projectOperationFingerprint(project, setup, setup.operations.find((op) => op.id === FINISH)!, SNAPSHOT, TOOL)
}

describe('P1-F2 parallel finish start point follows the previous operation', () => {
  it('re-generates when the previous operation is reordered, disabled or edited', () => {
    const project = base()
    const original = fp(project)
    expect(fp(base())).toBe(original)

    // Reorder: 'wide' (the previous operation) and 'named-pocket' swap places.
    const reordered = withOperations(project, ([a, b, c, finish]) => [a, c, b, finish])
    expect(fp(reordered)).not.toBe(original)

    // Disable: the previous enabled operation becomes 'named-pocket'.
    const disabled = withOperations(project, (ops) => ops.map((op) =>
      op.id === 'wide' ? { ...op, enabled: false } : op))
    expect(fp(disabled)).not.toBe(original)

    // Edit: the previous operation now cuts a different loop, so it ends elsewhere.
    const edited = withOperations(project, (ops) => ops.map((op) =>
      op.id === 'wide' ? { ...op, params: { ...op.params, loopIds: ['L1'] } } : op))
    expect(fp(edited)).not.toBe(original)
  })
})
