// WO-3303, WO-3321: the Overview page (M1 w2-machine): one tile per area in rows of three that
// share a height, each with its one-line caption, three facts, the "N to fix" pill and an
// "Open <area> >" link; the Machine tile carries the shaded gantry. Under the tiles sits what a
// machine with no controller definition still needs from today's panel (setup, G30, park).
// WO-3353: the Machine tile warns when the machine has no usable safe Z.
import type { ReactNode } from 'react'
import { useText } from '../../i18n'
import { Pill } from '../../components/kit'
import { machineTravel, withMachineSafeZ } from '../../types'
import type { MachineDefinitionPanelState } from '../../components/machine/definition/useMachineDefinitionPanel'
import { GantryDrawing } from './GantryDrawing'
import type { FixingItem } from './fixing'
import { Pane } from './Pane'
import { SafeZNotice } from './SafeZNotice'
import { ToolChangeParkSection } from '../../components/machine/definition/ToolChangeParkSection'
import { TILE_AREAS, tileFacts, type TileArea } from './overviewTiles'
import type { DefinitionArea } from './windowState'

export interface OverviewPageProps {
  readonly panel: MachineDefinitionPanelState
  readonly items: readonly FixingItem[]
  /** What the left list's badge counts for an area. */
  badge(area: DefinitionArea): number
  readonly areaLabel: (area: DefinitionArea) => string
  open(area: DefinitionArea): void
  /** Today's setup editors, shown under the tiles when the machine needs them. */
  readonly setup?: ReactNode
}

export function OverviewPage({ panel, items, badge, areaLabel, open, setup }: OverviewPageProps) {
  const t = useText('ui2-machine.wo3303')
  const machine = panel.draft
  const travel = machineTravel(machine)
  const words = {
    notSet: t('notSet'), notWired: t('notWired'), none: t('noneDefined'), cw: t('dirCw'), ccw: t('dirCcw'),
    vfd: t('driveVfd'), relay: t('driveRelay'), controllerOutput: t('driveOutput'), byName: t('byName'),
    homingOrder: (order: readonly string[]) => (order.length === 0 ? t('notSet') : order.length === 1 ? order[0] : t('homingOrderValue', { first: order[0], rest: order.slice(1).join(' ') })),
    faults: (count: number) => (count === 0 ? t('faultsNone') : t('toFix', { count })),
  }
  const controllerProblems = items.filter(i => i.area === 'controller').length
  return (
    <Pane title={t('navOverview')} caption={t('overviewHelp')} testId="machine-overview" className="ui2-machine-overview">
      <div className="ui2-machine-tiles">
        {TILE_AREAS.map((area: TileArea) => {
          const n = badge(area)
          const label = areaLabel(area)
          return (
            <article key={area} className="ui2-machine-tile" data-testid={`machine-overview-card-${area}`} aria-label={label}>
              <header className="ui2-machine-tile-head">
                <span className="ui2-machine-tile-title">{label}</span>
                {n > 0 && <Pill tone="warn" label={t('toFix', { count: n })} testId={`machine-overview-fix-${area}`} />}
              </header>
              <p className="ui2-machine-tile-caption">{t(`caption_${area}`)}</p>
              {area === 'machine' && (
                <div className="ui2-machine-tile-art">
                  <GantryDrawing travel={travel} label={t('gantryLabel', { x: travel.x, y: travel.y, z: travel.z })} />
                </div>
              )}
              <dl className="ui2-machine-facts" data-testid={`machine-overview-facts-${area}`}>
                {tileFacts(machine, area, words, controllerProblems).map(f => (
                  <div key={f.label + (f.params?.name ?? '')} className="ui2-machine-fact">
                    <dt>{f.params ? f.params.name : t(f.label)}</dt>
                    <dd>{f.value}</dd>
                  </div>
                ))}
              </dl>
              {/* WO-3353: no usable safe Z: say so, and offer the recommended one. A save also joins an open draft so the window's Save keeps it. */}
              {area === 'machine' && (
                <SafeZNotice machine={machine} where="machine" onSaved={z => { if (panel.dirty) panel.editDraft(m => withMachineSafeZ(m, z)) }} />
              )}
              {/* the owner 11-20: where the tool change parks is a machine setting (was the Macros TC chip) */}
              {area === 'machine' && <ToolChangeParkSection />}
              <button type="button" className="ui2-machine-tile-go" data-testid={`machine-overview-open-${area}`} onClick={() => open(area)}>
                {t('openArea', { area: label })}
              </button>
            </article>
          )
        })}
      </div>
      {setup}
    </Pane>
  )
}
