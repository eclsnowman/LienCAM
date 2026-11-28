// WO-3377: "Select other". Everything under the pointer, nearest first, in a list at the pointer:
// the parts and stocks a click there may select or, while an operation card's pick box is armed (its
// holes or its floor), the loops or faces that pick takes, hidden ones behind included. The pointer
// on an entry lights that item in the view; choosing it picks it exactly as a click on it would, so
// it lands in the armed pick box when one is armed, else in the selection. An entry keeps the item's
// identity (part or stock id, loop id, solid and face index): nothing is looked up again by position.
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { ContextMenu, type ContextMenuItem } from '../../components/kit'
import { useText } from '../../i18n'
import { useCamStore } from '../../store'
import { candidateLabel, selectOther, selectOtherViewport, type OpenList, type Words } from './selectOtherState'

const ITEM = 'ui2-select-other-item-'
const itemIndex = (target: EventTarget | null): number | null => {
  const el = target instanceof Element ? target.closest<HTMLElement>(`[data-testid^="${ITEM}"]`) : null
  const n = el ? Number(el.dataset.testid!.slice(ITEM.length)) : NaN
  return Number.isInteger(n) ? n : null
}

function OpenSelectOther({ list }: { list: OpenList }) {
  const t = useText('ui2-select-other.wo3377') as unknown as Words
  const project = useCamStore(s => s.project)
  const items = useMemo<ContextMenuItem[]>(() => list.candidates.map((c, i) => ({
    id: String(i),
    label: candidateLabel(project, c, t),
    testId: `${ITEM}${i}`,
    band: c.kind === 'stock' ? 'stock' : 'item',
    run: () => { selectOtherViewport()?.commitPickCandidate?.(c) },
  })), [list, project, t])
  // the pointer (or keyboard focus) on an entry lights its item in the view
  useEffect(() => {
    const hover = (e: Event) => {
      const i = itemIndex(e.target)
      selectOtherViewport()?.setPickCandidateHover?.(i === null ? null : list.candidates[i] ?? null)
    }
    document.addEventListener('pointerover', hover)
    document.addEventListener('focusin', hover)
    return () => {
      document.removeEventListener('pointerover', hover)
      document.removeEventListener('focusin', hover)
      selectOtherViewport()?.setPickCandidateHover?.(null)
    }
  }, [list])
  return (
    <ContextMenu
      title={t('title', { n: list.candidates.length })}
      titleIcon="layer"
      items={items}
      at={list.at}
      onClose={selectOther.close}
      returnFocus={list.opener}
      testId="ui2-select-other"
    />
  )
}

export function SelectOtherHost() {
  const list = useSyncExternalStore(selectOther.subscribe, selectOther.get)
  return list === null ? null : <OpenSelectOther key={`${list.at.x},${list.at.y}`} list={list} />
}
