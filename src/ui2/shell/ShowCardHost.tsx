// M3 (B2): the one Show card of a workspace, bottom right of its view: the Look control on top
// (where the view has one), the registry's Show rows of the workspace by group ("In the view",
// the toolpath moves listed under their counted heading, then the fold-out rows), and the header with
// how much is shown. Rows that do not apply are left out by their `present`. A row whose lamp
// reads something besides the cam store (Model's rows) names it with `subscribe`.
import { useEffect, useState } from 'react'
import { useText } from '../../i18n'
import { Segmented, Select, ShowCard, Slider, type ShowItem, type ViewStyle } from '../../components/kit'
import { resolveMessage } from '../../notices'
import { units } from '../../lib/units'
import { useCamStore } from '../../store'
import { useRegistryVersion, useWorkspaceRegistry, type ShowRowRegistration, type Workspace } from '../registry'
import { onShowCardToggle } from './showCardOpen'
import { setRenderedEnabled, setRenderedEnvironment, setRenderedExposure } from '../../lib/viewport/renderedPreferences'
import { useRenderedPreferences } from '../../components/viewport/useRenderedPreferences'
import { RENDERED_ENVIRONMENTS, RENDERED_EXPOSURE_MAX, RENDERED_EXPOSURE_MIN, type RenderedEnvironmentId } from '../../lib/viewport/renderedEnvironments'

/** The view's look, where the workspace's view has one to set. */
export interface ShowCardLook {
  readonly value: ViewStyle
  /** The underlying looks this view draws; Rendered is a shared display effect. */
  readonly options?: readonly ViewStyle[]
  onChange(style: ViewStyle): void
}

const LOOKS = [
  ['shaded', 'lookShaded'], ['shaded-edges', 'lookEdges'], ['wireframe', 'lookWireframe'], ['hidden-edges', 'lookHidden'],
  ['rendered', 'lookRendered'],
] as const satisfies readonly (readonly [ViewStyle | 'rendered', string])[]

const LIGHT_KEYS = {
  default: 'lightDefault', studio: 'lightStudio', shop: 'lightShop', sunset: 'lightSunset', outdoor: 'lightOutdoor',
} as const satisfies Record<RenderedEnvironmentId, string>

/** V4: the Rendered look's light and exposure, shown under Look only while Rendered is on. */
function RenderedLightRows() {
  const t = useText('ui2-shell.wo3285')
  const { environment, exposure } = useRenderedPreferences()
  const stops = (exposure > 0 ? '+' : exposure < 0 ? '\u2212' : '') + units.format('none', Math.abs(exposure), { precision: 1, withUnit: false })
  return (
    <div className="ui2-rendered-light" data-testid="show-rendered-light">
      <span className="ui2-rendered-light-label">{t('renderedLight')}</span>
      <Select<RenderedEnvironmentId> testId="show-light" inputTestId="show-light-input" ariaLabel={t('renderedLight')} value={environment}
        options={RENDERED_ENVIRONMENTS.map(id => ({ value: id, label: t(LIGHT_KEYS[id]) }))}
        onChange={setRenderedEnvironment} />
      <span className="ui2-rendered-light-label">{t('renderedExposure')}</span>
      <span className="ui2-rendered-exposure">
        <Slider testId="show-exposure" ariaLabel={t('renderedExposure')} min={RENDERED_EXPOSURE_MIN} max={RENDERED_EXPOSURE_MAX} step={0.1}
          value={exposure} onChange={setRenderedExposure} />
        <output className="ui2-rendered-exposure-value" data-testid="show-exposure-value">{stops}</output>
      </span>
    </div>
  )
}

/** Re-read the rows when any row's own source changes. */
function useRowSources(rows: readonly ShowRowRegistration[]): void {
  const [, bump] = useState(0)
  useEffect(() => {
    const undo = rows.flatMap(r => (r.subscribe ? [r.subscribe(() => bump(n => n + 1))] : []))
    return () => { for (const u of undo) u() }
  }, [rows])
}

export function WorkspaceShowCard({ workspace, look, defaultOpen = false, testId = 'ui2-showcard' }: {
  workspace: Workspace; look?: ShowCardLook; defaultOpen?: boolean; testId?: string
}) {
  const t = useText('ui2-shell.wo3285')
  const rendered = useRenderedPreferences()
  const registry = useWorkspaceRegistry()
  // open or shut by its header, Escape or the view toolbar's View style button; a new default resets it
  const [open, setOpen] = useState(defaultOpen)
  const [lastDefault, setLastDefault] = useState(defaultOpen)
  if (lastDefault !== defaultOpen) { setLastDefault(defaultOpen); setOpen(defaultOpen) }
  // another part opened: the card starts as it does for any part, never left open from the last one
  const part = useCamStore(s => s.activeModelItemId)
  const [lastPart, setLastPart] = useState(part)
  if (lastPart !== part) { setLastPart(part); setOpen(defaultOpen) }
  useEffect(() => onShowCardToggle(() => setOpen(o => !o)), [])
  useRegistryVersion()
  const allRows = registry.showRows(workspace)
  useRowSources(allRows)
  const shown = useCamStore(s => allRows.map(r => (r.present?.(s) ?? true ? '1' : '0')).join(''))
  const rows = allRows.filter((_, i) => shown[i] === '1')
  useCamStore(s => rows.map(r => (r.isOn(s) ? '1' : '0')).join(''))
  const lit = rows.map(r => (r.isOn(useCamStore.getState()) ? '1' : '0')).join('')
  const groupWord = { view: t('showGroupView'), moves: t('showGroupMoves') } as const
  const items: ShowItem[] = rows.map((r, i) => ({
    id: r.id, label: resolveMessage(r.labelKey), visible: lit[i] === '1',
    ...(r.swatchVar ? { swatchVar: r.swatchVar } : {}),
    ...(r.group === 'view' || r.group === 'moves' ? { group: groupWord[r.group] } : {}),
    ...(r.After ? { after: <r.After /> } : {}),
    ...(r.group === 'more' && r.Fold ? { fold: <r.Fold />, ...(r.toggleFold ? { toggleFold: true } : {}), ...(r.foldOpen ? { foldOpen: true } : {}) } : {}),
  }))
  const eyes = rows.map((r, i) => ({ r, on: lit[i] === '1' })).filter(x => x.r.group !== 'more')
  const moves = eyes.filter(x => x.r.group === 'moves')
  const off = eyes.filter(x => !x.on).length
  const summary = eyes.length === 0 ? undefined
    : off === 0 ? t('showAll')
      : off * 2 <= eyes.length ? t('showAllBut', { count: off })
        : t('showSomeOf', { on: eyes.length - off, total: eyes.length })
  return (
    <ShowCard
      key={defaultOpen ? 'open' : 'shut'}
      defaultOpen={defaultOpen}
      open={open}
      onOpenChange={setOpen}
      testId={testId}
      title={t('showTitle')}
      {...(summary !== undefined ? { summary } : {})}
      {...(look ? {
        head: {
          label: t('lookTitle'),
          content: <><Segmented<ViewStyle | 'rendered'> testId="show-look" ariaLabel={t('lookTitle')} value={rendered.enabled ? 'rendered' : look.value}
            options={LOOKS.filter(([value]) => value === 'rendered' || (look.options?.includes(value) ?? true)).map(([value, key]) => ({ value, label: t(key) }))}
            onChange={value => {
              setRenderedEnabled(value === 'rendered')
              // Leaving the effect for the retained look needs no shade rebuild.
              if (value !== 'rendered' && value !== look.value) look.onChange(value)
            }} />{rendered.enabled && <RenderedLightRows />}</>,
        },
      } : {})}
      {...(moves.length > 0 ? {
        foldedGroup: { group: groupWord.moves, count: t('showSomeOf', { on: moves.filter(x => x.on).length, total: moves.length }) },
      } : {})}
      items={items}
      onToggle={id => rows.find(r => r.id === id)?.toggle()}
    />
  )
}
