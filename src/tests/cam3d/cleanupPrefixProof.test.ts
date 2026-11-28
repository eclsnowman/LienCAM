import { expect, it } from 'vitest'
import { ZDexelField } from '../../cam3d/stock'
import { packPath, prepareLinkProofPrefix, runLinkProofJob, snapshotField, type LinkProofJob } from '../../cam3d/rough/levelLinkProof'
import type { IrMove } from '../../cam3d/ir/types'

it('branches a replayed cleanup prefix without losing cut-pose or lazy-stock certificates', () => {
  const bounds = { minX: 0, minY: 0, minZ: 0, maxX: 20, maxY: 20, maxZ: 4 }
  const prefix: IrMove[] = [
    { t: 'rapid', role: 'rapid', x: 2, y: 2, z: 5 },
    { t: 'feed', role: 'plunge', x: 2, y: 2, z: 1 },
    { t: 'feed', role: 'cut', x: 12, y: 2, z: 1 },
    { t: 'arc', role: 'cut', x: 12, y: 12, z: 1, i: 0, j: 5, cw: false },
  ]
  const moves: IrMove[] = [
    { t: 'rapid', role: 'rapid', x: 12, y: 12, z: 4 },
    { t: 'rapid', role: 'rapid', x: 7, y: 2, z: 4 },
    { t: 'rapid', role: 'rapid', x: 7, y: 2, z: 1 },
    { t: 'feed', role: 'finish', x: 10, y: 2, z: 1 },
    { t: 'rapid', role: 'rapid', x: 10, y: 12, z: 1 },
    { t: 'feed', role: 'finish', x: 11, y: 12, z: 1 },
  ]
  const job: LinkProofJob = { moves, prefix: packPath(prefix), stock: snapshotField(ZDexelField.fromBox(bounds, .4))!,
    cutter: { kind: 'flat', diameter: 2 }, clearanceZ: 5, materialTopZ: 4, stockProven: true, initialTip: null,
    stockBounds: bounds, motion: { rapidRate: 3000, feedRate: 800, plungeRate: 200 } }
  const previous = prepareLinkProofPrefix({ ...job, prefix: packPath(prefix.slice(0, 2)) })
  const branch = prepareLinkProofPrefix(job, {}, previous)!
  expect(branch).toBeTypeOf('function')
  const whole = runLinkProofJob(job).moves
  expect(branch(moves).moves).toEqual(whole)
  // The second candidate starts from the same prefix, not the first candidate's cuts.
  expect(branch(moves).moves).toEqual(whole)
})
