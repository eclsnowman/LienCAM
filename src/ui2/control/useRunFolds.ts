// WO-3394 (design C1): the New UI Run layout's fold state, lifted out of ControlPage. In the New UI
// the operator's layout (WO-3308) places the modules. Machine, Work offsets and Tool fold to their
// one-line headers when the layout folds them, and by window size (all three in a compact window,
// Machine in a short one; CONTROL-LAYOUT 3.8, c6). The chevron folds and opens them for this
// session, until the window changes size class. Behaviour is exactly WO-3298's; only the home moved.
import { useCallback, useRef, useState } from 'react'
import { useText } from '../../i18n'
import { WCS_LIST, type OffsetsPanelUi2 } from '../../components/machine/OffsetsPanel'
import { placementOf } from '../control-arrange/layout'
import { useControlLayout, type ControlLayoutApi } from '../control-arrange/useControlLayout'
import { initialRunSize, type RunSize } from './ControlRunLayout'

export type RunFoldId = 'machine' | 'offsets' | 'tool'
export interface RunFold { readonly folded: boolean; onToggle(): void }

export interface RunFolds {
  readonly layoutApi: ControlLayoutApi
  readonly runSize: RunSize
  /** ControlRunLayout's onSizeChange */
  onRunSize(size: RunSize): void
  readonly folded: Readonly<Record<RunFoldId, boolean>>
  fold(id: RunFoldId): RunFold
  /** Work offsets' New UI fold props and words */
  readonly offsets: OffsetsPanelUi2
}

export function useRunFolds(machineId: string): RunFolds {
  const t = useText('ui2-control.wo3298')
  const layoutApi = useControlLayout(machineId)
  // seeded from the window, so a compact window's folds and machine bar are right from the first frame
  const [runSize, setRunSize] = useState<RunSize>(initialRunSize)
  const [override, setOverride] = useState<Readonly<Partial<Record<RunFoldId, boolean>>>>({})
  const lastRunSize = useRef(runSize)
  const onRunSize = useCallback((size: RunSize) => {
    // the session's folds go back to the size's own when the size class changes
    const was = lastRunSize.current
    if (was.compact !== size.compact || was.short !== size.short) setOverride({})
    lastRunSize.current = size
    setRunSize(size)
  }, [])
  // folded by size: Machine from a short window down, Work offsets and Tool in a compact one (c6)
  const sizeFold = { machine: runSize.compact || runSize.short, offsets: runSize.compact, tool: runSize.compact }
  const folded = {
    machine: override.machine ?? (sizeFold.machine || placementOf(layoutApi.layout, 'machine').folded),
    offsets: override.offsets ?? (sizeFold.offsets || placementOf(layoutApi.layout, 'offsets').folded),
    tool: override.tool ?? (sizeFold.tool || placementOf(layoutApi.layout, 'tool').folded),
  }
  const fold = (id: RunFoldId): RunFold => ({
    folded: folded[id],
    onToggle: () => setOverride((f) => ({ ...f, [id]: !folded[id] })),
  })
  const offsets: OffsetsPanelUi2 = {
    folded: folded.offsets,
    onFold: fold('offsets').onToggle,
    words: { active: t('offsets.active'), all: t('offsets.all', { count: WCS_LIST.length }), fold: t('fold'), open: t('open') },
  }
  return { layoutApi, runSize, onRunSize, folded, fold, offsets }
}
