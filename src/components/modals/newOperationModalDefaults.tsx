import { textFor } from '../../i18n'
const tx = textFor('cam-operations-new-operation')
// BK-178-DECOMP: pure configuration + defaults extracted verbatim from
// NewOperationModal.tsx. No hooks, no component state -- module-level constants,
// the Tab vocabulary, the tab strip config, the viewport accessor, and the
// per-op-type parameter defaults. Kept behaviour-identical (byte-for-byte
// values); this file only relocates them so the wizard body/hook modules can
// share one source of truth without the 5900-line component owning them inline.

import type { ReactNode } from 'react'
import type { FeedrateOverride } from '../../types'
import { defaultFeedrateOverride as feedSeed, type FeedSeedMachine as SliceFeedSeedMachine } from '../../store/slices/toolpaths'
import { Layers, Wrench, SlidersHorizontal, Ruler, Link2, MousePointer2, Gauge } from './modalIcons'
import type { VpHandle } from '../panels/DesignTree'

// ── Viewport accessor ─────────────────────────────────────────────────────────
export const getVp = (): VpHandle | null =>
  ((window as unknown as Record<string, unknown>).__cncViewport as VpHandle) ?? null

// ── Defaults ──────────────────────────────────────────────────────────────────

export {
  defaultHeights, defaultPasses, defaultLinking, defaultContourParams, defaultPocketParams, defaultACParams, defaultFaceParams, defaultEngraveParams, defaultVCarveParams, defaultDrillParams, defaultBoreParams, defaultThreadMillParams, defaultChamferParams, newChamferParams,
} from '../../kernel/parameterDefaults'

/** The machine facts an operation's feed seed reads. */
export type FeedSeedMachine = SliceFeedSeedMachine

/** THE ONE FEED SEED (WO-1642). It lives with the toolpath store slice (WO-3295), so the New UI's
 *  Operation card seeds from the same function; today's callers keep this name. */
export function defaultFeedrateOverride(...args: Parameters<typeof feedSeed>): FeedrateOverride {
  return feedSeed(...args)
}

export type Tab = 'type' | 'tool' | 'geometry' | 'passes' | 'heights' | 'linking' | 'feedrate'

export const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: 'type',     get label() { return tx('newOperationModalDefaults.Type_Name') }, icon: <Layers size={13} /> },
  { id: 'tool',     get label() { return tx('newOperationModalDefaults.Tool') },        icon: <Wrench size={13} /> },
  { id: 'geometry', get label() { return tx('newOperationModalDefaults.Geometry') },    icon: <MousePointer2 size={13} /> },
  { id: 'passes',   get label() { return tx('newOperationModalDefaults.Passes') },      icon: <SlidersHorizontal size={13} /> },
  { id: 'heights',  get label() { return tx('newOperationModalDefaults.Heights') },     icon: <Ruler size={13} /> },
  { id: 'linking',  get label() { return tx('newOperationModalDefaults.Linking') },     icon: <Link2 size={13} /> },
  { id: 'feedrate', get label() { return tx('newOperationModalDefaults.Feedrate') },    icon: <Gauge size={13} /> },
]
