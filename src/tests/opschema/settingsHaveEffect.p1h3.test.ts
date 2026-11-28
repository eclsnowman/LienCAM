// P1-H3 guard, shard 1 of 7: every 2D and hole operation, plus the inventory check and the audit.
// Sharded so the heavy 3D cases run in parallel workers; together the shards cover every
// WORKS row of src/tests/evidence/P1-H3/TABLE.md.
import { vi } from 'vitest'
import { typedMock } from '../support/typedMock'
import { settingsGuard } from './settingsHaveEffect.p1h3.harness'

// The 3D transport and cached mesh run in process (see settingsHaveEffect.p1h3.harness.ts).
vi.mock('../../cam3d/integration/appClient', async original => {
  const { transport } = await import('./settingsHaveEffect.p1h3.transport')
  return typedMock<typeof import('../../cam3d/integration/appClient')>({ ...await original<typeof import('../../cam3d/integration/appClient')>(), getCam3dClient: () => transport.client as never })
})
vi.mock('../../cam3d/integration/parallel3dOperation', async original => {
  const { transport } = await import('./settingsHaveEffect.p1h3.transport')
  return typedMock<typeof import('../../cam3d/integration/parallel3dOperation')>({ ...await original<typeof import('../../cam3d/integration/parallel3dOperation')>(), acquirePartMesh: async () => transport.mesh as never })
})
vi.mock('../../lib/stepCache', async original => typedMock<typeof import('../../lib/stepCache')>({ ...await original<typeof import('../../lib/stepCache')>(), loadCachedStep: async () => new ArrayBuffer(8) }))

settingsGuard({ name: '2d', inventory: true, audit: true, select: row => !['adaptive_3d','steep_shallow_3d','waterline_3d','parallel_3d','scallop_3d','pencil_3d'].includes(row.op) })
