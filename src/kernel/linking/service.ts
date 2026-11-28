// Shared linking service. Family adapters supply candidates to the non-cutting contract.
// Policy is descriptive, not a runtime switch; link-outcome rows are diagnostics.
// Approach/retract primitives, role feed rows and the clearance table remain headless:
// stock and timing use the existing production helpers, without store or UI imports.

import * as primitives from './primitives'
import { planNonCuttingLink } from './nonCuttingLink'
import { buildLinkedPath } from './finishLinker3d'
import { linkWaterlinePasses } from './waterlineLinker'
import { ROLE_FEED_TABLE, feedRowFor, IR_ROLE_TO_LINK_ROLE, IR_ROLE_TO_RATE, resolveRoleFeed } from './roles'
import { STANDOFFS, standoffMm } from './standoffs'
import { classifyLinkCase, classifyLinkOutcome, linkSpans } from './cases'
import { familyLinkOutcomes } from './mapping'
import { LINKING_POLICY, type LinkingPolicy } from './policy'

export interface LinkingService {
  readonly planNonCuttingLink: typeof planNonCuttingLink
  readonly policy: LinkingPolicy
  readonly primitives: typeof primitives
  /** The 3D raster finishing linker (Scallop and Surface Spiral; Parallel and Pencil go through linkFinishPasses). */
  readonly linkRaster3d: typeof buildLinkedPath
  /** Waterline's profile candidates, using the shared non-cutting proof/choice. */
  readonly linkWaterline: typeof linkWaterlinePasses
  readonly roles: typeof ROLE_FEED_TABLE
  readonly feedRowFor: typeof feedRowFor
  readonly irRoles: typeof IR_ROLE_TO_LINK_ROLE
  readonly irRates: typeof IR_ROLE_TO_RATE
  readonly resolveRoleFeed: typeof resolveRoleFeed
  readonly standoffs: typeof STANDOFFS
  readonly standoffMm: typeof standoffMm
  readonly linkSpans: typeof linkSpans
  readonly classifyLinkCase: typeof classifyLinkCase
  readonly classifyLinkOutcome: typeof classifyLinkOutcome
  readonly linkOutcomes: typeof familyLinkOutcomes
}

export function createLinkingService(): LinkingService {
  return Object.freeze({
    planNonCuttingLink,
    policy: LINKING_POLICY,
    primitives,
    linkRaster3d: buildLinkedPath,
    linkWaterline: linkWaterlinePasses,
    roles: ROLE_FEED_TABLE,
    feedRowFor,
    irRoles: IR_ROLE_TO_LINK_ROLE,
    irRates: IR_ROLE_TO_RATE,
    resolveRoleFeed,
    standoffs: STANDOFFS,
    standoffMm,
    linkSpans,
    classifyLinkCase,
    classifyLinkOutcome,
    linkOutcomes: familyLinkOutcomes,
  })
}
