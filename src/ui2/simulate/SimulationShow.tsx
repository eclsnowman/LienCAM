// M3 B12: the Simulation block of the Show card in Simulate (toolpath-simulate.png, callout 3).
// Every setting of the shipped playback panel's lower rows has its row here: stock removal and its
// resolution, stock opacity, path display with the trail and lead seconds, and the toolpath shown
// or hidden while the cut plays. The colour legend is the card's own Moves rows below.
import type { ReactNode } from 'react'
import { useText } from '../../i18n'
import { NumberField, Select, Slider, Toggle } from '../../components/kit'
import { simActions } from '../../components/simulation/simController'
import { useCamStore } from '../../store'
import { fmtDim, unitLabel } from '../../lib/ui/unitFormat'
import { useSimulate } from './useSimulate'
import './simulate.css'

export const RES_TAGS = [
  { value: 1, tag: 'resFast' }, { value: 0.5, tag: 'resNormal' }, { value: 0.25, tag: 'resFine' }, { value: 0.1, tag: 'resVeryFine' },
] as const

function Row({ label, testId, children }: { label: string; testId: string; children: ReactNode }) {
  return (
    <div className="ui2-simshow-row" data-testid={testId}>
      <span className="ui2-simshow-label">{label}</span>
      <span className="ui2-simshow-value">{children}</span>
    </div>
  )
}

export function SimulationShow() {
  const t = useText('ui2-simulate-view.wo3297')
  const vm = useSimulate()
  const units = useCamStore(s => s.appSettings.displayUnits)
  const act = simActions()
  const { sim } = vm
  return (
    <div className="ui2-simshow" data-testid="sim-show">
      <Row label={t('stockRemovalShort')} testId="sim-show-stock">
        {/* 11-05: the kit checkbox (Toggle), the one on/off look; the row names it */}
        <Toggle testId="sim-stock-removal" ariaLabel={t('stockRemoval')} label="" on={vm.stockSim} onChange={on => act?.setStockSim(on)} />
        {vm.stockSim && (
          <Select testId="sim-resolution" ariaLabel={t('resolution')} value={String(vm.resolution)}
            onChange={v => vm.setResolution(Number(v))}
            options={RES_TAGS.map(r => ({ value: String(r.value), label: `${fmtDim(r.value, units)} ${unitLabel(units)} (${t(r.tag)})` }))} />
        )}
      </Row>
      <Row label={t('stockOpacity')} testId="sim-show-opacity">
        <Slider testId="sim-stock-opacity" ariaLabel={t('stockOpacity')} min={0.15} max={1} step={0.05} value={vm.opacity} onChange={vm.setOpacity} />
        <span className="ui2-simshow-num" data-testid="sim-stock-opacity-value">{t('percent', { value: Math.round(vm.opacity * 100) })}</span>
      </Row>
      <Row label={t('pathShort')} testId="sim-show-path">
        <Select testId="sim-path-display" ariaLabel={t('pathDisplay')} value={sim.trailMode ? 'trail' : 'layer'}
          onChange={v => act?.setTrailMode(v === 'trail')}
          options={[{ value: 'layer', label: t('pathPreview') }, { value: 'trail', label: t('pathTrail') }]} />
      </Row>
      {sim.trailMode && (
        <>
          <Row label={t('trailLead')} testId="sim-show-trail">
            <NumberField testId="sim-trail-seconds" ariaLabel={t('trailSeconds')} quantity="time" min={0} max={sim.trailLimitSeconds} step={0.1}
              value={sim.trailSeconds} onChange={v => v !== null && act?.setTrailSeconds('recent', v)} />
            <span className="ui2-simshow-sep" aria-hidden="true">/</span>
            <NumberField testId="sim-lead-seconds" ariaLabel={t('leadSeconds')} quantity="time" min={0} max={sim.trailLimitSeconds} step={0.1}
              value={sim.leadSeconds} onChange={v => v !== null && act?.setTrailSeconds('upcoming', v)} />
          </Row>
          <p className="ui2-sim-hint ui2-simshow-hint" data-testid="sim-trail-limit">{t('trailLimit', { max: sim.trailLimitSeconds })}</p>
        </>
      )}
      <Row label={t('toolpathRow')} testId="sim-show-toolpath">
        <Select testId="sim-hide-toolpath" ariaLabel={t('hideToolpath')} value={vm.hideToolpath ? 'hidden' : 'shown'}
          onChange={v => vm.setHideToolpath(v === 'hidden')}
          options={[{ value: 'shown', label: t('toolpathShown') }, { value: 'hidden', label: t('toolpathHidden') }]} />
      </Row>
    </div>
  )
}
