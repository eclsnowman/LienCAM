// Owner 2026-11-09: Control uses the shared Show rows for view layers and moves.
import type { ControlLayers } from './PreviewViewControls'
import type { ShowItem } from '../../components/kit/types'
import { ShowCard } from '../../components/kit'
import { useText } from '../../i18n'
import { useCamStore } from '../../store'
import { ROLE_TOKENS } from '../../theme/viewportColors'
import { MOVE_ROWS } from '../toolpath/showRows'

export function ControlMoveLegend({ present, layers }: { present: ReadonlySet<string>; layers: ControlLayers }) {
  const t = useText('ui2-shell.wo3285')
  const view = useText('ui2-control-view.m3b13')
  const rows = [
    {id:'stock', visible:layers.stock, toggle:layers.onStock},
    {id:'toolpath', visible:layers.toolpath, toggle:layers.onToolpath},
    ...(layers.model === null ? [] : [{id:'model' as const, visible:layers.model, toggle:layers.onModel}]),
    {id:'grid', visible:layers.grid, toggle:layers.onGrid},
  ] as const
  const word = useText('ui2-toolpath-post.wo3296')
  const hidden = useCamStore(s => s.viewer.hiddenToolpathRoles)
  const moves = MOVE_ROWS.filter(([, , roles]) => roles.some(r => present.has(r))).map(([id, key, roles]) => ({
    id, label: word(key), visible: roles.every(r => !hidden.includes(r)), swatchVar: ROLE_TOKENS[roles[0]] as `--${string}`,
    group: t('showGroupMoves'),
  }))
  const intended: ShowItem = {
    id: 'intendedStock', label: view('row.intendedStock'), visible: layers.intendedStock === true,
    group: t('showGroupView'),
    availability: layers.intendedStock === null
      ? { ready: false, reason: 'ui2-control-view.m3b13:intendedStockUnavailable' } : undefined,
  }
  const items: readonly ShowItem[] = [...rows.map(r => ({id:r.id, label:view(`row.${r.id}`), visible:r.visible, group:t('showGroupView')})), intended, ...moves]
  const available = items.filter(i => i.availability?.ready !== false)
  const off = available.filter(i => !i.visible).length
  const count = t('showSomeOf', { on: moves.filter(i => i.visible).length, total: moves.length })
  return <ShowCard testId="control-preview-show" title={t('showTitle')}
    summary={off === 0 ? t('showAll') : off * 2 <= available.length ? t('showAllBut', { count: off }) : t('showSomeOf', {on:available.length-off,total:available.length})}
    items={items} foldedGroup={{ group: t('showGroupMoves'), count }} onToggle={id => {
      if (id === intended.id) { if (layers.intendedStock !== null) layers.onStock(); return }
      const row = rows.find(r => r.id === id)
      if (row) { row.toggle(); return }
      const roles = MOVE_ROWS.find(row => row[0] === id)?.[2] ?? []
      const toShow = roles.filter(r => hidden.includes(r))
      for (const role of toShow.length > 0 ? toShow : roles) useCamStore.getState().toggleToolpathRole(role)
    }} />
}
