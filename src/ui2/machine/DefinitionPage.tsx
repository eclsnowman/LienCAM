// WO-3303, WO-3321: one definition area of the selected machine, as a pane of the Machine window
// (title, caption, "to fix" pill, Revert / Save / Apply to machine at the header's right end).
// The area bodies are today's area components (the same record, the same store writes), plus the
// area's own list of what needs fixing. Kind and controller sit at the top of the Controller page;
// the software-side capabilities fold into All settings. A defined machine's Machine page has its
// own body (MachinePage).
import { useText } from '../../i18n'
import { Button, Pill, PropRow, Section, Select, Segmented, TextField } from '../../components/kit'
import {
  MACHINE_CONTROLLER_OPTIONS, MACHINE_KIND_OPTIONS, LinuxControllerNetworkSetup, ReferencePositionsSection,
} from '../../components/machine/MachineDefinitionPanel'
import type { MachineDefinitionPanelState } from '../../components/machine/definition/useMachineDefinitionPanel'
import { ControllerSetupSection } from '../../components/machine/definition/ControllerSetupSection'
import { ControllerDefinitionSection } from '../../components/machine/definition/ControllerDefinitionSection'
import { ImportIssuesSection } from '../../components/machine/definition/ImportIssuesSection'
import { SkewField } from '../../components/machine/definition/SkewField'
import { OperatorStopParkSection } from '../../components/machine/definition/OperatorStopParkSection'
import { ToolChangeParkSection } from '../../components/machine/definition/ToolChangeParkSection'
import { CoolantCapabilitySection } from '../../components/machine/definition/CoolantCapabilitySection'
import { DriveFaultInputsSection } from './areas/DriveFaultInputsSection'
import { SetupWalkthrough } from '../../components/machine/definition/setup/SetupWalkthrough'
import { useMachineControl } from '../../store/machineControlStore'
import type { ControllerType, MachineKind } from '../../types'
import { capabilityRows } from './capabilities'
import type { FixingItem } from './fixing'
import { Pane } from './Pane'
import { AllSettingsSection } from './areas/AllSettingsSection'
import { ProbingSection } from './areas/ProbingSection'
import { SpindleSection } from './areas/SpindleSection'
import { OutputsArea } from './areas/OutputsArea'
import { ControllerArea, controllerLinkSummary } from './areas/ControllerArea'
import { ControllerHelp } from './areas/ControllerHelp'
import { setMachinePage, type DefinitionArea } from './windowState'
import './definition-sections.css'

type Panel = MachineDefinitionPanelState

/** What today's panel puts under its section bar on the Overview and Controller sections. */
export function LinuxSetupBlock({ panel }: { panel: Panel }) {
  const t = useText('machine-definition.wo3207')
  if (!panel.linuxSetup.available && !panel.linuxSetup.serialPermission) return null
  return (
    <div className="ui2-machine-network">
      {panel.linuxSetup.available && (
        <Section caption={t('networkTitle')}>
          <LinuxControllerNetworkSetup state={panel.linuxSetup} />
        </Section>
      )}
      {panel.linuxSetup.serialPermission && <p className="ui2-machine-note" role="status" data-testid="linux-serial-permission">{panel.linuxSetup.serialPermission}</p>}
    </div>
  )
}

/** The shared computer-link editor keeps its native controls and all connection callbacks. */
function ControllerSetupBlock({ panel }: { panel: Panel }) {
  const t = useText('control-screens-not-probing')
  return (
    <div className="ui2-machine-hosted ui2-machine-hosted-setup">
      <Section caption={t('ControllerSetupSection.text005')} summary={controllerLinkSummary(panel)} actions={<ControllerHelp text={t('ControllerSetupSection.text006')} />}>
        <ControllerSetupSection {...panel} unitsInside />
      </Section>
    </div>
  )
}

/** Whether the setup walkthrough is up on this page. The window owns it, so it outlives this page
 *  being remounted when the draft gains a controller definition (the walkthrough's first Next). */
export interface WalkthroughView { readonly show: boolean; open(): void; close(): void }

export function DefinitionPage({ panel, page, items, walkthrough, bare = false }: { panel: Panel; page: DefinitionArea; items: readonly FixingItem[]; walkthrough: WalkthroughView; bare?: boolean }) {
  const t = useText('ui2-machine.wo3303')
  const { show: showWalkthrough, open: openWalkthrough, close: closeWalkthrough } = walkthrough
  const { def, draft, editDraft } = panel
  // the areas' own links (GRBL table, fault settings) navigate the window, not the hook's hidden section
  const state = { ...panel, section: page, setSection: (area: Panel['section']) => setMachinePage(area) } as Panel
  // what the validator files under the whole definition is fixed on the Machine page
  const here = items.filter(i => i.area === page || (page === 'machine' && i.area === 'overview'))
  const body = (
    <div className="ui2-machine-definition ui2-machine-section-page" data-testid="machine-definition" data-page={page} data-machine-id={draft.id}>
      {page === 'allSettings' && (
        <div className="ui2-machine-bar" data-testid="machine-def-bar">
          <TextField testId="machine-def-search" ariaLabel={t('findSetting')} placeholder={t('findSetting')} value={panel.settingSearch} onChange={panel.setSettingSearch} />
        </div>
      )}
      {page === 'controller' && (
        <div className="ui2-machine-props" data-testid="machine-def-bar">
          <PropRow label={t('kind')}>
            <Segmented
              testId="machine-def-kind" ariaLabel={t('kind')} value={draft.kind ?? 'router'}
              options={MACHINE_KIND_OPTIONS.map(k => ({ value: k.value, label: k.label }))}
              onChange={v => editDraft(m => ({ ...m, kind: v as MachineKind }))}
            />
          </PropRow>
          <PropRow label={t('controllerLabel')}>
            <Select
              testId="machine-def-controller" ariaLabel={t('controllerLabel')} value={draft.controller}
              options={[
                ...(MACHINE_CONTROLLER_OPTIONS.some(c => c.value === draft.controller) ? [] : [{ value: draft.controller, label: draft.controller }]),
                ...MACHINE_CONTROLLER_OPTIONS.map(c => ({ value: c.value, label: c.label })),
              ]}
              onChange={v => editDraft(m => ({ ...m, controller: v as ControllerType }))}
            />
          </PropRow>
        </div>
      )}
      {here.length > 0 && (
        <ul className="ui2-machine-fixing ui2-machine-fixing-here" data-testid="machine-def-fixing">
          {here.map(i => <li key={i.id} data-testid="machine-def-fixing-item">{i.text}</li>)}
        </ul>
      )}
      {showWalkthrough ? <SetupWalkthrough {...state} onExit={closeWalkthrough} /> : (
        <div className="ui2-machine-area" data-testid={`machine-area-${page}`}>
          {page === 'controller' && <LinuxSetupBlock panel={panel} />}
          {!def && page === 'controller' && (<><ControllerSetupBlock panel={state} />{panel.importIssues.length > 0 && <div className="ui2-machine-hosted"><ImportIssuesSection {...state} /></div>}</>)}
          {!def && page !== 'controller' && page !== 'overview' && (
            <div className="ui2-machine-undefined" data-testid="machine-def-section-undefined">
              <p className="ui2-machine-note">{t('undefinedNote', { name: draft.name })}</p>
              <Button kind="momentary" testId="machine-def-section-define" label={t('defineMachine')} onPress={panel.defineController} />
              <Button kind="momentary" testId="machine-def-run-walkthrough" label={t('runWalkthrough')} onPress={openWalkthrough} />
            </div>
          )}
          {!def && page === 'overview' && (
            <>
              <ControllerSetupBlock panel={state} />
              {panel.importIssues.length > 0 && <div className="ui2-machine-hosted"><ImportIssuesSection {...state} /></div>}
              <div className="ui2-machine-hosted"><ControllerDefinitionSection {...state} /></div>
              <Button kind="momentary" testId="machine-def-panel-run-walkthrough" label={t('runWalkthrough')} onPress={openWalkthrough} />
              <div className="ui2-machine-hosted">
              {panel.setupKind !== 'serial' && (
                <SkewField machine={draft} typed={panel.skewTyped} onTyped={panel.setSkewTyped} onChange={editDraft} standalone unitsInside />
              )}
              <CoolantCapabilitySection machine={draft} onChange={editDraft} />
              <ReferencePositionsSection machine={draft} onChange={editDraft} />
              <OperatorStopParkSection machine={draft} onChange={editDraft} />
              <ToolChangeParkSection />
              </div>
            </>
          )}
          {def && page === 'allSettings' && <AllSettingsSection {...state} />}
          {page === 'allSettings' && <CapabilitiesSection machine={draft} />}
          {def && page === 'spindle' && <SpindleSection {...state} />}
          {def && page === 'probing' && <ProbingSection {...state} def={def} />}
          {def && page === 'controller' && (
            <>
              <ControllerArea {...state} onWalkthrough={openWalkthrough} faultInputs={<DriveFaultInputsSection machine={draft} onChange={editDraft} />} />
              <div className="ui2-machine-hosted"><ControllerDefinitionSection {...state} /></div>
            </>
          )}
          {def && page === 'outputs' && <OutputsArea machine={draft} onChange={editDraft} />}
        </div>
      )}
    </div>
  )
  if (bare) return body
  const n = here.length
  return (
    <Pane
      testId={`machine-pane-${page}`}
      title={t(PAGE_KEY[page])}
      caption={t(`caption_${page}`)}
      end={(
        <>
          {n > 0 && <Pill tone="warn" label={t('toFix', { count: n })} testId="machine-page-fix" />}
          <SaveActions panel={panel} />
        </>
      )}
    >
      {body}
    </Pane>
  )
}

const PAGE_KEY = {
  overview: 'navOverview', machine: 'navMachine', spindle: 'navSpindle',
  outputs: 'navOutputs', probing: 'navProbing', controller: 'navController', allSettings: 'navAllSettings',
} as const satisfies Record<DefinitionArea, string>

/** Revert, Save and Apply to machine: the same three actions the hosted editors always had, at the
 *  right end of the page's header. Apply to machine shows while the machine this record describes
 *  is connected: it saves, then sends the definition to the controller (offline it can send
 *  nothing, so it is not offered). */
export function SaveActions({ panel, save = true }: { panel: Panel; save?: boolean }) {
  const t = useText('ui2-machine.wo3303')
  const { def, dirty, saved, revert, handleApply, applying, editsConnectedMachine } = panel
  const connected = useMachineControl(s => s.connectionPhase === 'connected')
  return (
    <span className="ui2-machine-actions">
      {save && <Button kind="momentary" testId="machine-def-revert" label={t('revert')} onPress={() => { if (dirty) revert() }} />}
      {save && <Button kind="momentary" testId="machine-def-save" emphasis="primary" label={saved && !dirty ? t('saved') : t('save')} onPress={() => { void panel.save() }} />}
      {def && editsConnectedMachine && connected && (
        <Button kind="momentary" testId="machine-def-apply" label={applying ? t('applying') : t('applyToMachine')} onPress={() => { void handleApply() }} />
      )}
    </span>
  )
}

/** The software-side machine capabilities (moved from Settings, M17): what LienCAM itself enforces
 *  for this machine. A section of All settings, folded until opened. */
function CapabilitiesSection({ machine }: { machine: Panel['draft'] }) {
  const t = useText('ui2-machine.wo3303')
  const rows = capabilityRows(machine, {
    notConfigured: t('capNotConfigured'),
    axisNotStated: axis => t('capAxisNotStated', { axis }),
    backOff: (order, backOff) => t('capBackOff', { order, backOff }),
    probingConfigured: t('capProbingConfigured'),
    probingNone: t('capProbingNone'),
    relays: t('capRelays'),
  })
  return (
    <Section caption={t('capTitle')} defaultOpen={false} testId="machine-capabilities">
      <table className="ui2-machine-table" data-testid="machine-capabilities-table">
        <thead><tr><th>{t('capCapability')}</th><th>{t('capDefinition')}</th><th>{t('capEnforcedBy')}</th></tr></thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.id} data-testid={`machine-capability-${r.id}`}>
              <th scope="row">{t(`cap_${r.id}`)}</th><td>{r.value}</td><td>{t('capSoftware')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  )
}
