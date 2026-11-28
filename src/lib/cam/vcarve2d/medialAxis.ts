// Compatibility entry for V-carve callers. All numerical work and defaults
// belong to the kernel service; this file only translates the object boundary.
import { createMedialService, packMedialRegions, unpackMedialPaths } from '../../../kernel/medial'
import type { AxisPath, MedialAxisOptions, Region } from '../../../kernel/medial'
export type { Pt, Region, AxisNode, AxisPath, MedialAxisOptions } from '../../../kernel/medial'

const service = createMedialService()
export function medialAxis(input: Region, opts: MedialAxisOptions): AxisPath[] {
  return unpackMedialPaths(service.batch(packMedialRegions([{ region: input, settings: opts }])))
}
