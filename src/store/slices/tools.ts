// WO-3302: the Tool library's engine-facing reads for the New UI screens, which may not import the
// kernel themselves (UI standard 10). Today this is the advisory programmed cut of a tool's own
// preset; the writes stay with the store's tool actions.
import {
  CUT_REASON, RUBBING_CHIP_THICKNESS_MM, estimateProgrammedCut, type Estimate,
} from '../../kernel/estimators'
import type { FeedsAndSpeeds, Tool } from '../../types'

export { CUT_REASON, RUBBING_CHIP_THICKNESS_MM }
export type { Estimate }

/** What the programmed depth, stepover, speed and feed ask of a tool cutting on its side. */
export function programmedCutFor(tool: Tool, feeds: FeedsAndSpeeds) {
  return estimateProgrammedCut({
    toolType: tool.type, diameterMm: tool.diameter, flutes: tool.numberOfFlutes, fluteLengthMm: tool.fluteLength,
    rpm: feeds.rpm, feedMmMin: feeds.feedRate, axialDepthMm: feeds.depthOfCut, radialDepthMm: feeds.stepover,
  })
}
