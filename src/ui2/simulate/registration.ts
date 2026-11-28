// WO-3297 (UI M2 W2-4): what the Simulate lane adds to the New UI: the ribbon groups Mode,
// Show, Check and Report, the Simulation card, the playback strip and the Show card rows, with
// the commands behind the buttons. Found by the shell from this file name (WO-3306).
import { READY, type CommandSpec } from '../../commands'
import { useCamStore } from '../../store'
import { isWorkholdingGeometry } from '../../store/dispatchGeo'
import { SimulationCard } from './SimulationCard'
import { focusPlaybackSpeed } from './PlaybackSpeed'
import { PlaybackStrip } from './PlaybackStrip'
import { setSectionOpen } from './cardState'
import { simActions, getSimSnapshot } from '../../components/simulation/simController'
import { chooseDisplayMode, openSetupSheet, playPause, rolesPresent, stepSpeed, toggleSection, toggleStockRemoval } from './useSimulate'
import { useSimulationChrome } from './chrome'
import { ModeSwitch, StockModes, enterSimulate, enterToolpaths, simulateAvailability } from './ModeSwitch'
import { SimulationShow } from './SimulationShow'
import type { RegistryState, RibbonGroupRegistration, WorkspaceRegistration } from '../registry'

const text = (key: string) => `ui2-simulate-view.wo3297:${key}` as const
const NOTHING_TO_PLAY = 'cam-operations-new-operation:SimulationPanel.Generate_an_operation_to_simulate' as const

/** Playback needs something generated; the reason is the one the shipped panel already gives. */
const whenGenerated = () => (getSimSnapshot().idle
  ? { ready: false as const, reason: NOTHING_TO_PLAY }
  : READY)

const viewer = () => useCamStore.getState().viewer
const modeIs = (mode: string) => viewer().stockSimEnabled && viewer().stockSimDisplayMode === mode

function command(
  id: `simulate.${string}`, labelKey: ReturnType<typeof text>, group: string, kind: CommandSpec['kind'],
  run: () => void, extra: Partial<CommandSpec> = {},
): CommandSpec {
  return { id, labelKey, place: 'simulate', group, kind, availability: () => READY, run, ...extra }
}

const commands: readonly CommandSpec[] = [
  command('simulate.playPause', text('actPlay'), 'playback', 'latched', playPause, { availability: whenGenerated, isOn: () => getSimSnapshot().playing, icon: 'step-next' }),
  command('simulate.rewind', text('actRewind'), 'playback', 'momentary', () => simActions()?.rewind(), { availability: whenGenerated, icon: 'step-first' }),
  command('simulate.skipEnd', text('actSkipEnd'), 'playback', 'momentary', () => simActions()?.skipEnd(), { availability: whenGenerated, icon: 'step-last' }),
  command('simulate.speed', text('actSpeed'), 'playback', 'momentary', focusPlaybackSpeed, { icon: 'speed' }),
  command('simulate.slower', text('actSlower'), 'playback', 'momentary', () => stepSpeed(-1)),
  command('simulate.faster', text('actFaster'), 'playback', 'momentary', () => stepSpeed(1)),
  command('simulate.stockRemoval', text('actStockRemoval'), 'show', 'latched', toggleStockRemoval, { isOn: () => viewer().stockSimEnabled, icon: 'stock-removal' }),
  command('simulate.cutStock', text('actCutStock'), 'stock', 'choice', () => chooseDisplayMode('stock'), { isOn: () => modeIs('stock'), icon: 'cut-stock' }),
  command('simulate.compare', text('actCompare'), 'stock', 'choice', () => chooseDisplayMode('compare'), { isOn: () => modeIs('compare'), icon: 'compare' }),
  command('simulate.target', text('actTarget'), 'stock', 'choice', () => chooseDisplayMode('target'), { isOn: () => modeIs('target'), icon: 'sim-target' }),
  command('simulate.section', text('actSection'), 'check', 'latched', () => { toggleSection(); setSectionOpen('section', viewer().sectionEnabled) }, { isOn: () => viewer().sectionEnabled, icon: 'sim-section' }),
  command('simulate.contact', text('actContact'), 'check', 'momentary', () => setSectionOpen('results', true), { availability: whenGenerated, icon: 'collisions' }),
  command('simulate.deviation', text('actDeviation'), 'check', 'momentary', () => setSectionOpen('deviation', true), { icon: 'deviation' }),
  command('simulate.cycleTime', text('actCycleTime'), 'report', 'momentary', () => setSectionOpen('feed', true), { icon: 'cycle-time' }),
  command('simulate.setupSheet', text('actSetupSheet'), 'report', 'momentary', openSetupSheet, { icon: 'setup-sheet' }),
  // M3 B12: the Toolpaths | Simulate switch (the Toolpath tab's two views)
  command('simulate.modeToolpaths', text('modeToolpaths'), 'mode', 'choice', enterToolpaths, { icon: 'show-path' }),
  command('simulate.modeSimulate', text('modeSimulate'), 'mode', 'choice', enterSimulate, { availability: simulateAvailability, icon: 'simulate' }),
]

const action = (id: string, labelKey: ReturnType<typeof text>) => ({ id, labelKey, commandId: `simulate.${id}` as const, form: 'big' as const })

// M3 B12 (toolpath-simulate.png): the Toolpaths | Simulate switch first in both ribbons, then
// Owner 2026-11-10: playback and speed have one home in the bottom strip.
// Stock (Stock removal, then Cut stock, Compare, Target:
// the shipped panel's checkbox and three display buttons), Check (Section, Contact, Deviation) and Report (Cycle time, Setup sheet)
const groups: readonly RibbonGroupRegistration[] = [
  { id: 'sim-mode', workspace: ['toolpath', 'simulate'], order: 0, captionKey: text('groupMode'), Component: ModeSwitch,
    actions: [action('modeToolpaths', text('modeToolpaths')), action('modeSimulate', text('modeSimulate'))] },
  { id: 'sim-stock', workspace: 'simulate', order: 400, captionKey: text('groupStock'), Component: StockModes,
    actions: [action('stockRemoval', text('actStockRemoval')), action('cutStock', text('actCutStock')), action('compare', text('actCompare')), action('target', text('actTarget'))] },
  { id: 'sim-check', workspace: 'simulate', order: 500, captionKey: text('groupCheck'),
    actions: [action('section', text('actSection')), action('contact', text('actContact')), action('deviation', text('actDeviation'))] },
  { id: 'sim-report', workspace: 'simulate', order: 600, captionKey: text('groupReport'),
    actions: [action('cycleTime', text('actCycleTime')), action('setupSheet', text('actSetupSheet'))] },
]

const hidden = (role: string | readonly string[]) => (state: RegistryState) => ![role].flat().some(r => state.viewer.hiddenToolpathRoles.includes(r))
// a row is on when every one of its roles shows; pressing it shows the hidden ones, or hides all
const toggleRoles = (roles: readonly string[]) => () => {
  const store = useCamStore.getState()
  const hiddenNow = roles.filter(r => store.viewer.hiddenToolpathRoles.includes(r))
  for (const r of hiddenNow.length > 0 ? hiddenNow : roles) store.toggleToolpathRole(r)
}

const roleRow = (id: string, order: number, labelKey: ReturnType<typeof text>, swatchVar: `--mv-${string}`, roles: readonly string[]) => ({
  id, workspace: 'simulate' as const, order, group: 'moves' as const, labelKey, swatchVar,
  present: (state: RegistryState) => rolesPresent(state).some(r => roles.includes(r)),
  isOn: hidden(roles), toggle: toggleRoles(roles),
})

export const registration: WorkspaceRegistration = {
  owner: 'simulate',
  ribbonGroups: groups,
  propertiesCards: [{
    id: 'simulation', workspace: 'simulate', kind: 'simulation', order: 100, titleKey: text('cardTitle'), icon: 'show-stock',
    useChrome: useSimulationChrome, matches: () => true, Component: SimulationCard,
  }],
  stripItems: [{ id: 'sim-playback', workspace: 'simulate', order: 100, Component: PlaybackStrip }],
  showRows: [
    { id: 'simToolpath', workspace: 'simulate', order: 110, group: 'view', labelKey: text('showToolpath'),
      isOn: state => state.viewer.showToolpath, toggle: () => useCamStore.getState().toggleViewerFlag('showToolpath') },
    { id: 'simToolFlutes', workspace: 'simulate', order: 120, group: 'view', labelKey: text('showToolFlutes'), swatchVar: '--vp-tool-flutes',
      isOn: state => state.viewer.showToolFlutes, toggle: () => useCamStore.getState().toggleViewerFlag('showToolFlutes') },
    { id: 'simToolBody', workspace: 'simulate', order: 130, group: 'view', labelKey: text('showToolShank'), swatchVar: '--vp-tool-shank',
      isOn: state => state.viewer.showToolBody, toggle: () => useCamStore.getState().toggleViewerFlag('showToolBody') },
    { id: 'simFixtures', workspace: 'simulate', order: 140, group: 'view', labelKey: text('showFixtures'),
      present: state => state.project.geometry.some(isWorkholdingGeometry),
      isOn: state => state.viewer.showFixtures, toggle: () => useCamStore.getState().toggleViewerFlag('showFixtures') },
    { id: 'simModel', workspace: 'simulate', order: 160, group: 'view', labelKey: text('showModel'),
      isOn: state => state.viewer.showWorkpiece, toggle: () => useCamStore.getState().toggleViewerFlag('showWorkpiece') },
    // M3 B12: the old playback panel's settings, a fold-out row of the Show card that starts open
    { id: 'simSettings', workspace: 'simulate', order: 50, group: 'more', labelKey: text('showSimTitle'), Fold: SimulationShow, foldOpen: true,
      isOn: () => true, toggle: () => {} },
    roleRow('simMoveCut', 200, text('moveCut'), '--mv-cut', ['cut']),
    roleRow('simMoveRapid', 210, text('moveRapid'), '--mv-rapid', ['rapid']),
    roleRow('simMoveFast', 220, text('moveFast'), '--mv-fast', ['fast_traverse']),
    roleRow('simMoveRamp', 230, text('moveRamp'), '--mv-ramp', ['helix', 'ramp']),
    roleRow('simMovePlunge', 240, text('movePlunge'), '--mv-plunge', ['plunge']),
    roleRow('simMoveFinish', 260, text('moveFinish'), '--mv-finish', ['finish']),
    roleRow('simMoveLink', 265, text('moveLink'), '--mv-fast', ['link']),
    roleRow('simMoveStepover', 270, text('moveStepover'), '--mv-stepover', ['stepover']),
    roleRow('simMoveWall', 280, text('moveWall'), '--mv-wall', ['wall_follow']),
    roleRow('simMoveLead', 290, text('moveLead'), '--mv-lead', ['lead_in', 'lead_out']),
  ],
  commands,
}
