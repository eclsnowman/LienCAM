import { projectOperationFingerprint } from '../../lib/cam/generationFingerprint'
import type { Project } from '../../types'

/**
 * Synthetic current input for Load/transfer tests, not evidence of CAM generation.
 * Keep the saved moves and resolved planes exactly; only author fixture stamps.
 * The shipped examples can legitimately become stale after a generator revision.
 * Tests of their actual saved freshness must use the unmodified project instead.
 */
export function currentLoadFixture(saved: Project): Project {
  const project = structuredClone(saved)
  for (const setup of project.setups) for (const operation of setup.operations) {
    if (operation.status !== 'ready') continue
    if (!operation.resolvedHeights || !operation.toolpathMoves?.length) {
      throw new Error(`Load fixture lacks saved output: ${operation.name}`)
    }
    operation.generationFingerprint = projectOperationFingerprint(
      project, setup, operation, operation.resolvedHeights,
    )
  }
  return project
}
