// M3 B12: the Toolpaths | Simulate switch, first in the Toolpath ribbon and in the Simulate one
// (toolpath-simulate.png, callout 1). It says which view is on and flips it, the way Sketch and
// Model sit side by side in Design. The strip's Play still enters Simulate and plays at once.
import { useText } from '../../i18n'
import { Button } from '../../components/kit'
import { READY, type Availability } from '../../commands'
import { useCamStore } from '../../store'
import { useActiveWorkspaceId } from '../shell/workspaces'
import { enterPlayModePaused, exitPlayMode } from '../toolpath/play'
import { getSimSnapshot, simActions } from '../../components/simulation/simController'
import { chooseDisplayMode, toggleStockRemoval, type SimDisplayMode } from './useSimulate'
import './simulate.css'

/** Simulate plays the setup's operations; with none anywhere there is nothing to play (the
 *  reason Toolpath's Play job already gives). */
export function simulateAvailability(): Availability {
  return useCamStore.getState().project.setups.some(s => s.operations.length > 0)
    ? READY
    : { ready: false, reason: 'ui2-toolpath-post.wo3296:reasonNoOperations' }
}

/** Into Simulate without starting playback: the switch shows the cut, Play runs it. */
export function enterSimulate(): void {
  enterPlayModePaused()
}

/** Back to the plain toolpaths; playback pauses. */
export function enterToolpaths(): void {
  if (getSimSnapshot().playing) simActions()?.pause()
  exitPlayMode()
}

export function ModeSwitch() {
  const t = useText('ui2-simulate-view.wo3297')
  const workspace = useActiveWorkspaceId()
  // the availability reads the operations; re-render when they come or go
  useCamStore(s => s.project.setups.some(x => x.operations.length > 0))
  const simulating = workspace === 'simulate'
  const avail = simulateAvailability()
  return (
    <span className="ui2-modeswitch" role="group" aria-label={t('groupMode')} data-testid="sim-mode-switch" data-mode={simulating ? 'simulate' : 'toolpaths'}>
      <Button kind="choice" form="small" icon="show-path" testId="sim-mode-toolpaths" commandId="simulate.modeToolpaths"
        label={t('modeToolpaths')} hint={t('modeToolpathsHint')} selected={!simulating} onSelect={() => { if (simulating) enterToolpaths() }} />
      <Button kind="choice" form="small" icon="simulate" testId="sim-mode-simulate" commandId="simulate.modeSimulate"
        label={t('modeSimulate')} hint={t('modeSimulateHint')} selected={simulating} availability={simulating ? READY : avail}
        onSelect={() => { if (!simulating) enterSimulate() }} />
    </span>
  )
}

const MODES: readonly { readonly mode: SimDisplayMode; readonly key: 'actCutStock' | 'actCompare' | 'actTarget'; readonly hint: 'hintCutStock' | 'hintCompare' | 'hintTarget'; readonly icon: string }[] = [
  { mode: 'stock', key: 'actCutStock', hint: 'hintCutStock', icon: 'cut-stock' },
  { mode: 'compare', key: 'actCompare', hint: 'hintCompare', icon: 'compare' },
  { mode: 'target', key: 'actTarget', hint: 'hintTarget', icon: 'sim-target' },
]

/** The Stock group of the Simulate ribbon: Stock removal (lamp lit while the stock is cut), then
 *  Cut stock, Compare, Target, one of them lit while it is (the shipped panel's checkbox and three
 *  display buttons). */
export function StockModes() {
  const t = useText('ui2-simulate-view.wo3297')
  const on = useCamStore(s => s.viewer.stockSimEnabled)
  const mode = useCamStore(s => s.viewer.stockSimDisplayMode)
  return (
    // a fragment: the buttons sit straight in the group's grid, so the band lays them out as its own
    <>
      {/* a lit segment like its neighbours (a lamp would not fit the band's big buttons) */}
      <Button kind="choice" form="big" icon="stock-removal" testId="sim-ribbon-stock-removal" commandId="simulate.stockRemoval"
        label={t('actStockRemoval')} hint={t('hintStockRemoval')} selected={on} onSelect={toggleStockRemoval} />
      {MODES.map(m => (
        <Button key={m.mode} kind="choice" form="big" icon={m.icon} testId={`sim-display-${m.mode}`} commandId={`simulate.${m.mode === 'stock' ? 'cutStock' : m.mode}`}
          label={t(m.key)} hint={t(m.hint)} selected={on && mode === m.mode} onSelect={() => chooseDisplayMode(m.mode)} />
      ))}
    </>
  )
}
