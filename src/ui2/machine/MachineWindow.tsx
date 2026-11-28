// WO-3303, WO-3321: the Machine window (spec 5.1 dense tools; M1 pictures w2-machine and
// w3-machine-area). A full-screen window: the header strip names the machine's state, the
// machine and its kind; the left pane lists the LIBRARY of machines and the DEFINITION pages of
// the one shown, each with a round badge counting what still needs fixing; the page fills the
// rest. Opened from the machine pill, `machine.open` and `machine.openDefinition`.
import { useEffect, useRef, useState } from 'react'
import { addNewMachine, addPresetMachine } from './libraryRoute'
import { EXAMPLE_MACHINES } from '../../lib/machine/exampleMachines'
import { useText } from '../../i18n'
import { Button, Confirm, Pill, Window } from '../../components/kit'
import type { WindowNavItem } from '../../components/kit'
import { useCamStore } from '../../store'
import { useMachineDefinitionPanel } from '../../components/machine/definition/useMachineDefinitionPanel'
import { MACHINE_KIND_OPTIONS } from '../../components/machine/MachineDefinitionPanel'
import { useMachineChipView } from '../../components/toolbar/MachineStatusChip'
import { openHelpTopic } from '../../help/helpOpen'
import { RibbonDropPanel, useDropMenu } from '../ribbon-menu/RibbonDropMenu'
import { machineDefinitionText } from '../../lib/machine/machineDefinitionExport'
import { saveFile } from '../../lib/saveFile'
import { controllerDefinitionPins } from '../../types'
import { DefinitionPage, LinuxSetupBlock, type WalkthroughView } from './DefinitionPage'
import { KitPage } from './KitPage'
import { MachinePage } from './MachinePage'
import { OverviewPage } from './OverviewPage'
import { fixingCounts, fixingItems } from './fixing'
import {
  clearNewPicker, closeMachineWindow, MACHINE_PAGES, setMachinePage, setMachineWindowMachine, useMachineWindowState, type DefinitionArea,
  type MachinePage as Page,
} from './windowState'

const NAV_KEY = {
  overview: 'navOverview', machine: 'navMachine', spindle: 'navSpindle',
  outputs: 'navOutputs', probing: 'navProbing', controller: 'navController', allSettings: 'navAllSettings',
} as const satisfies Record<Page, string>

/** The nav id of a library machine (pages and machines share one list). */
const LIBRARY_PREFIX = 'library:'

export function MachineWindow() {
  const { open } = useMachineWindowState()
  const editing = useCamStore(s => s.activeModal === 'machine-config')
  return open ? <OpenMachineWindow visible={!editing} /> : null
}

function OpenMachineWindow({ visible }: { visible: boolean }) {
  const t = useText('ui2-machine.wo3303')
  const kitWords = useText('ui2-shop-library.m3c1')
  const { page, machineId, newPicker } = useMachineWindowState()
  const projectMachineId = useCamStore(s => s.project.machine.id)
  const library = useCamStore(s => s.machineLibrary)
  const defaultId = useCamStore(s => s.appSettings.defaultMachineId)
  const setProjectMachine = useCamStore(s => s.setProjectMachine)
  const setDefaultMachineId = useCamStore(s => s.setDefaultMachineId)
  const remove = useCamStore(s => s.removeMachineFromLibrary)
  const openModal = useCamStore(s => s.openModal)
  const { chip, label: stateLabel } = useMachineChipView()
  const [confirming, setConfirming] = useState(false)
  // null = the PROJECT machine (never the one Control drives, which the hook falls back to)
  const shown = machineId ?? projectMachineId
  const panel = useMachineDefinitionPanel({ machineId: shown, deferVfdEdits: true })
  const { draft, def } = panel
  // the page the setup walkthrough is up on; kept here so it outlives the page remounting when the
  // draft gains a controller definition, and is left behind when the window goes to another page
  const [walkthroughOnPage, setWalkthroughOnPage] = useState<DefinitionArea | null>(null)
  const walkthroughPage = walkthroughOnPage === page ? page : null
  const walkthroughOn = (area: DefinitionArea): WalkthroughView => ({
    show: walkthroughPage === area,
    open: () => setWalkthroughOnPage(area),
    close: () => setWalkthroughOnPage(null),
  })
  const items = fixingItems({
    problems: panel.problems,
    pinLabels: def ? controllerDefinitionPins(def).map(p => p.label) : [],
    importIssues: panel.importIssues,
  })
  const counts = fixingCounts(items)
  // what the validator files under the whole definition is fixed on the Machine page
  const badge = (id: Page) => (id === 'machine' ? counts.machine + counts.overview : id === 'overview' ? 0 : counts[id])
  const areaLabel = (area: DefinitionArea) => t(NAV_KEY[area])
  const nav: WindowNavItem[] = [
    ...library.map(m => ({
      id: LIBRARY_PREFIX + m.id,
      testId: `machine-library-row-${m.id}`,
      group: t('navLibrary'),
      label: m.name,
      meta: m.id === projectMachineId ? t('activeTag') : m.id === defaultId ? t('defaultTag') : undefined,
    })),
    ...MACHINE_PAGES.map(id => ({
      id,
      testId: `machine-nav-${id}`,
      group: t('navDefinition', { name: draft.name }),
      sub: true,
      label: areaLabel(id),
      badge: badge(id),
      badgeLabel: t('toFix', { count: badge(id) }),
    })),
    // UI M3 lane C1: the machine kit, saved with the definition
    { id: 'kit', testId: 'machine-nav-kit', group: t('navDefinition', { name: draft.name }), sub: true, label: kitWords('navKit') },
  ]
  const onNav = (id: string) => {
    if (id === 'kit') { setMachinePage('kit'); return }
    if (!id.startsWith(LIBRARY_PREFIX)) { setMachinePage(id as Page); return }
    const picked = id.slice(LIBRARY_PREFIX.length)
    setMachineWindowMachine(picked === projectMachineId ? null : picked)
    setMachinePage('overview')
  }
  const kind = MACHINE_KIND_OPTIONS.find(k => k.value === (draft.kind ?? 'router'))?.label ?? draft.kind ?? ''
  const exportShown = () => { void saveFile(`${draft.name.replace(/\s+/g, '_')}.machine.json`, machineDefinitionText(draft), 'application/json') }
  const inLibrary = library.find(m => m.id === shown)
  // one step: make it the project's machine and close the page; the record is used as it is
  const useThis = () => {
    setProjectMachine({ ...(inLibrary ?? draft) })
    closeMachineWindow()
  }
  return (
    <Window
      testId="machine-window"
      open={visible}
      size="full"
      title={draft.name}
      closeLabel={t('close')}
      onClose={closeMachineWindow}
      headerStart={(
        <span className="ui2-machine-state" data-testid="machine-window-state" data-state={chip.state}>
          <Pill tone="neutral" label={stateLabel} />
        </span>
      )}
      headerEnd={<Pill tone="accent" label={kind} testId="machine-window-kind" />}
      help={{ label: t('help'), onPress: () => openHelpTopic('machine-definition-catalog') }}
      nav={nav}
      navTitle={t('navTitle')}
      navActions={(
        <span className="ui2-machine-navactions">
          <NewMachineMenu label={t('newMachine')} blank={t('blankMachine')} autoOpen={newPicker === true} onShown={clearNewPicker} />
          <MachineMenu
            label={t('machineMenu', { name: draft.name })}
            items={[
              { id: 'default', label: t('makeDefault'), onPress: () => setDefaultMachineId(shown), hidden: inLibrary === undefined || shown === defaultId },
              { id: 'editor', label: t('openEditor'), onPress: () => openModal('machine-config') },
              { id: 'remove', label: t('removeMenu', { name: draft.name }), onPress: () => setConfirming(true), hidden: inLibrary === undefined },
            ]}
          />
        </span>
      )}
      activeNav={page}
      onNav={onNav}
      footerStart={[
        { label: t('importProfile'), onPress: () => openModal('machine-config') },
        { label: t('exportProfile'), onPress: exportShown },
      ]}
      footer={{
        cancel: { label: t('close'), onPress: closeMachineWindow },
        secondary: { label: t('useThisMachine'), onPress: useThis },
      }}
    >
      <div className="ui2-machine-window" data-testid="machine-window-body" data-page={page} data-machine-id={shown} data-in-project={shown === projectMachineId ? '' : undefined}>
        {page === 'overview' && (
          <OverviewPage
            panel={panel}
            items={items}
            badge={badge}
            areaLabel={areaLabel}
            open={setMachinePage}
            setup={(
              <>
                <LinuxSetupBlock panel={panel} />
                {/* a machine with no controller definition yet: today's setup, G30 and park editors live here */}
                {(!def || walkthroughPage === 'overview') && <DefinitionPage panel={panel} page="overview" items={items} walkthrough={walkthroughOn('overview')} bare />}
              </>
            )}
          />
        )}
        {page === 'kit' && <KitPage panel={panel} />}
        {page === 'machine' && def && walkthroughPage !== 'machine'
          ? <MachinePage panel={panel} def={def} items={items.filter(i => i.area === 'machine' || i.area === 'overview')} />
          : page !== 'overview' && page !== 'kit' && <DefinitionPage panel={panel} page={page} items={items} walkthrough={walkthroughOn(page)} />}
      </div>
      <Confirm
        testId="machine-library-confirm"
        open={confirming && inLibrary !== undefined}
        title={t('removeTitle')}
        sentence={t('removeSentence', { name: draft.name })}
        actionLabel={t('removeAction', { name: draft.name })}
        cancelLabel={t('cancel')}
        danger
        onConfirm={() => { if (inLibrary) { remove(inLibrary.id); setMachineWindowMachine(null) } setConfirming(false) }}
        onCancel={() => setConfirming(false)}
      />
    </Window>
  )
}

interface MenuItem { readonly id: string; readonly label: string; onPress(): void; readonly hidden?: boolean }

/** The nav pane's ⋯ menu: what the library does to the machine shown (make it the default, the
 *  full editor for the CAM half of the profile, remove it). */
function MachineMenu({ label, items }: { label: string; items: readonly MenuItem[] }) {
  const drop = useDropMenu()
  const wrap = useRef<HTMLSpanElement>(null)
  return (
    <span ref={wrap} className="ui2-machine-menuwrap" {...drop.wrapProps} onKeyDown={e => { if (e.key === 'Escape' && drop.anchor !== null) { e.stopPropagation(); drop.close() } }}>
      <Button kind="momentary" form="icon" icon="more" emphasis="ghost" testId="machine-menu" label={label} onPress={() => drop.toggle(wrap.current)} />
      {drop.anchor !== null && (
        <RibbonDropPanel anchor={drop.anchor} label={label} testId="machine-menu-list" className="ui2-machine-menu" role="menu" align="end" onClose={drop.close}>
          {items.filter(i => !i.hidden).map(i => (
            <button key={i.id} type="button" role="menuitem" className="kit-menuitem" data-testid={`machine-menu-${i.id}`} onClick={() => { drop.close(); i.onPress() }}>{i.label}</button>
          ))}
        </RibbonDropPanel>
      )}
    </span>
  )
}

/** The + : a blank machine or one of the common hobby machines, each added and shown on this page. */
function NewMachineMenu({ label, blank, autoOpen, onShown }: { label: string; blank: string; autoOpen: boolean; onShown(): void }) {
  const drop = useDropMenu()
  const wrap = useRef<HTMLSpanElement>(null)
  const { open } = drop
  useEffect(() => {
    if (!autoOpen) return
    open(wrap.current)
    onShown()
  }, [autoOpen]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <span ref={wrap} className="ui2-machine-menuwrap" {...drop.wrapProps}>
      <Button kind="momentary" form="icon" icon="plus" emphasis="ghost" testId="machine-new" label={label} onPress={() => drop.toggle(wrap.current)} />
      {drop.anchor !== null && (
        <RibbonDropPanel anchor={drop.anchor} label={label} testId="machine-new-list" className="ui2-machine-menu" role="menu" align="end" onClose={drop.close}>
          <button type="button" role="menuitem" className="kit-menuitem" data-testid="machine-new-blank" onClick={() => { drop.close(); addNewMachine() }}>{blank}</button>
          {EXAMPLE_MACHINES.map(e => (
            <button key={e.key} type="button" role="menuitem" className="kit-menuitem" data-testid={`machine-new-${e.key}`} onClick={() => { drop.close(); addPresetMachine(e.key) }}>{e.name}</button>
          ))}
        </RibbonDropPanel>
      )}
    </span>
  )
}
