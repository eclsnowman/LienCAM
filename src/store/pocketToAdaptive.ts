// The Pocket card's Switch to Adaptive (owner ruling 11-13 (c)): the parameter mapping lives in the store
// so the screen never imports kernel defaults (UI standard 10).
import { defaultACParams } from '../kernel/parameterDefaults'
import { encodeAdaptiveMillingDirection } from '../lib/cam/types'
import type { ACParams, PocketParams } from '../lib/cam/types'

/** The same pocket as Adaptive Clearing: its region, tool, heights, passes and linking stay. */
export function adaptiveParamsFromPocket(pocket: PocketParams): ACParams {
  return {
    ...defaultACParams,
    geometryId: pocket.geometryId,
    loopIds: [...pocket.loopIds],
    ...(pocket.boundarySource !== undefined ? { boundarySource: pocket.boundarySource } : {}),
    ...(pocket.stockBottomOfCutWcsMm !== undefined ? { stockBottomOfCutWcsMm: pocket.stockBottomOfCutWcsMm } : {}),
    climb: encodeAdaptiveMillingDirection(pocket.direction),
    helixDiameter: pocket.helixDiameter,
    wallFinish: pocket.finishContour,
    ...(pocket.heightReference !== undefined ? { heightReference: pocket.heightReference } : {}),
    ...(pocket.planeOffset !== undefined ? { planeOffset: pocket.planeOffset } : {}),
    ...(pocket.referencePlaneGeo ? { referencePlaneGeo: { ...pocket.referencePlaneGeo } } : {}),
  }
}
