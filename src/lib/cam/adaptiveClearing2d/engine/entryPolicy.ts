// SPDX-License-Identifier: Apache-2.0
// WO-3420: read-only entry-policy seam for emitters outside the adaptive engine.
// Keep the planner and 3D swept-disk proof on the same policy record.
import { ADAPTIVE_POLICY } from '../../../../kernel/ops/adaptive/policy'

export const SIDE_RESEED_CLEAR_UNCUT_MAX = ADAPTIVE_POLICY.caps.sideReseedClearUncutMax
