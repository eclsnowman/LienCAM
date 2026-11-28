import { vi } from 'vitest'
import type { ReloadableViewport } from '../../lib/viewport/restoreScene'

/** UI doubles still participate in New/Open's mandatory scene reset contract. */
export function viewportSceneStub<T extends object>(overrides: T): T & Pick<ReloadableViewport, 'clearScene' | 'rebuildStock'> {
  return {
    clearScene: vi.fn<ReloadableViewport['clearScene']>(),
    rebuildStock: vi.fn<ReloadableViewport['rebuildStock']>(),
    ...overrides,
  }
}
