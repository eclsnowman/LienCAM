// WO-3390 (design W3-3): the Machine window's Controller area from the kit, at the Control page's
// type sizes. The same facts and writes as the classic area (this computer's link, profile import
// and export, the declared UCCNC board, the e-stop pin, faults, trajectory basics and the built-in
// commands), with the classic testIds kept. This computer's link editor and the two trajectory
// settings are still the classic ones inside their kit sections (a later W3-3 slice).
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { textFor, useText } from '../../../i18n'
import { Button, PropRow, Section, Select, WarnSign } from '../../../components/kit'
import { ControllerSetupSection } from '../../../components/machine/definition/ControllerSetupSection'
import { GeneralNotSent } from '../../../components/machine/definition/GeneralSection'
import { FAULT_SIGNAL_ROWS } from '../../../components/machine/definition/AutomationFields'
import { exportMachineProfile, faultSignalEnabled, TRAJECTORY_BASIC_FIELDS } from '../../../components/machine/definition/ControllerArea'
import { BUILTIN_IDS, useBuiltinCommand } from '../../../components/machine/definition/BuiltinCommandsSection'
import type { MachineDefinitionPanelState } from '../../../components/machine/definition/useMachineDefinitionPanel'
import { MacroEditor } from '../../../components/machine/MacroEditor'
import { controllerSurface } from '../../../lib/machine/controllerSurface'
import { uccncBoardName, uccncBoardOptions, uccncBoardUnknownName, withUccncBoardDeviceType } from '../../../lib/machine/controllerBoard'
import { machineActionOverride, type BuiltinActionId } from '../../../lib/machine/machineActions'
import { machineActionRecord, useMachineActions } from '../../../store/machineActionsStore'
import { controllerDisplayName, resolveDeclaredController } from '../../../lib/machine/machineChoice'
import { useCamStore } from '../../../store'
import type { ControllerType } from '../../../types'
import { PinField } from './PinField'
import { SegmentMergingSection } from './SegmentMergingSection'
import { ControllerHelp } from './ControllerHelp'

const controlText = textFor('control-screens-not-probing')

export function controllerLinkSummary(state: Pick<MachineDefinitionPanelState, 'setupKind' | 'bridgePort' | 'editsConnectedMachine' | 'connectionPhase'>) {
  const t = textFor('ui2-machine-areas.wo3390')
  const link = state.setupKind === 'bridge' ? t('linkBridge', { port: state.bridgePort })
    : state.setupKind === 'gateway' ? 'LinuxCNC' : state.setupKind === 'simulator' ? t('linkSimulator') : t('linkSerial')
  return `${link} / ${t(state.editsConnectedMachine && state.connectionPhase === 'connected' ? 'linkConnected' : 'linkOffline')}`
}

/** One built-in command: what the stock button sends, with "default" or a Reset beside the box. */
function CommandRow({ machineId, controller, action }: { machineId: string; controller: ControllerType | null; action: BuiltinActionId }) {
  const cmd = useBuiltinCommand(machineId, controller, action)
  const t = useText('control-screens-not-probing')
  const label = t(`BuiltinCommandsSection.${action}`)
  return (
    <PropRow label={label}>
      <span className="ui2-machine-command">
        <span className="ui2-machine-command-field">
          <textarea
            className="ui2-machine-code" rows={Math.max(1, cmd.text.split('\n').length)} value={cmd.text} spellCheck={false}
            data-testid={`machine-def-command-${action}`} aria-label={controlText('BuiltinCommandsSection.text001', { value1: label })}
            aria-invalid={cmd.error === null ? undefined : true}
            onChange={e => cmd.setText(e.target.value)} onFocus={cmd.focus} onBlur={cmd.blur}
          />
          {/* P11-14 (owner 11-25): a command that cannot be read is a red sign, its words on hover */}
          {cmd.error !== null && <WarnSign tone="error" className="ui2-machine-pin-problem" testId={`machine-def-command-${action}-error`} text={cmd.error} />}
        </span>
        {cmd.overridden
          ? (
            <Button
              kind="momentary" form="small" testId={`machine-def-command-${action}-reset`} label={controlText('BuiltinCommandsSection.text004')}
              hint={controller ? controlText('BuiltinCommandsSection.text002', { value1: controllerDisplayName(controller) }) : controlText('BuiltinCommandsSection.text003')}
              onPress={cmd.reset}
            />
          )
          : <span className="ui2-machine-muted" data-testid={`machine-def-command-${action}-default`}>{controlText('BuiltinCommandsSection.text006')}</span>}
      </span>
    </PropRow>
  )
}

export function ControllerArea({ onWalkthrough, faultInputs, ...state }: MachineDefinitionPanelState & { onWalkthrough(): void; faultInputs?: ReactNode }) {
  useText('control-screens-not-probing')
  const t = useText('ui2-machine-areas.wo3390')
  const { def, draft, editDraft, importIssues, patchIoPin, pinProblem, polarityBoxFor, setSection, unsent } = state
  const addConsoleEvent = useCamStore(s => s.addConsoleEvent)
  const openModal = useCamStore(s => s.openModal)
  const surface = controllerSurface(draft)
  const [macros, setMacros] = useState(false)
  const legacyCommands = useMachineActions(s => s.byMachine[draft.id])
  const commandRecord = useCamStore(s => machineActionRecord(s, draft.id))
  const overrides = machineActionOverride(commandRecord ?? draft, legacyCommands)
  const customCommands = BUILTIN_IDS.filter(id => overrides?.[id] !== undefined).length

  // as the classic area: import issues go to the console once per issue per machine, not on the page
  const reported = useRef(new Set<string>())
  useEffect(() => {
    for (const issue of importIssues) {
      const key = `${draft.id}:${issue.key}:${issue.message}`
      if (reported.current.has(key)) continue
      reported.current.add(key)
      addConsoleEvent({ severity: 'info', source: 'machine', message: `${issue.key} - ${issue.message}` })
    }
  }, [importIssues, draft.id, addConsoleEvent])

  const raw = draft.controllerBoard?.deviceType
  const board = draft.controller === 'uccnc' && typeof raw === 'number' && Number.isFinite(raw) ? raw : null
  const boardName = uccncBoardName(board)
  const resolution = resolveDeclaredController(draft)
  const controller = resolution.ok ? resolution.controller : null
  const faultsOn = FAULT_SIGNAL_ROWS.filter(row => faultSignalEnabled(unsent, row)).length

  return (
    <div className="ui2-machine-areabody ui2-controller-columns" data-testid="machine-def-controller-area">
      <div className="ui2-controller-column">
      <Section testId="machine-def-controller-this-computer" caption={t('thisComputer')} summary={controllerLinkSummary(state)} actions={<ControllerHelp text={t('thisComputerSummary')} />}>
        <div className="ui2-machine-legacy ui2-machine-legacy-setup">
          <ControllerSetupSection {...state} vfdReferenceOnly unitsInside />
        </div>
        {surface.grblSettings && (
          <div className="ui2-machine-actions">
            <Button kind="momentary" testId="machine-def-controller-grbl-table-link" label={controlText('ControllerArea.text012')} hint={controlText('ControllerArea.text011')} onPress={() => setSection('allSettings')} />
          </div>
        )}
      </Section>

      {(surface.uccncProfile || draft.controller === 'uccnc') && (
        <Section testId="machine-def-controller-board" caption={t('profileAndBoard')} summary={board === null ? controlText('ControllerArea.text010') : boardName ?? uccncBoardUnknownName(board)}>
          {surface.uccncProfile && (
            <div className="ui2-machine-actions" data-testid="machine-def-controller-profile">
              <Button kind="momentary" testId="machine-def-controller-import" label={controlText('ControllerArea.text004')} hint={controlText('ControllerArea.text003')} onPress={() => openModal('machine-config')} />
              <Button kind="momentary" testId="machine-def-controller-export" label={controlText('ControllerArea.text006')} hint={controlText('ControllerArea.text005')} onPress={() => { if (def) exportMachineProfile(def, draft, addConsoleEvent) }} />
            </div>
          )}
          {draft.controller === 'uccnc' && (
            <div className="ui2-machine-rows" data-drives-this-app="">
              <PropRow label={controlText('ControllerArea.text008')}>
                {/* WO-1732: the SAME shared writer the All settings row calls; a stored type the table
                    does not know is kept and shown as unknown, never converted */}
                <Select
                  testId="machine-def-controller-board-select" ariaLabel={controlText('ControllerArea.text009')}
                  value={board === null ? '' : String(board)}
                  options={[
                    { value: '', label: controlText('ControllerArea.text010') },
                    ...(board !== null && boardName === null ? [{ value: String(board), label: uccncBoardUnknownName(board) }] : []),
                    ...uccncBoardOptions().map(o => ({ value: String(o.deviceType), label: o.name })),
                  ]}
                  onChange={v => editDraft(m => withUccncBoardDeviceType(m, v === '' ? null : Number(v)))}
                />
              </PropRow>
            </div>
          )}
        </Section>
      )}

      {def && (
        <Section testId="machine-def-controller-estop" caption={controlText('ControllerArea.text013')} summary={t('pinSummary', { port: def.io.estop.port || t('notSet'), pin: def.io.estop.pin || t('notSet'), polarity: t(def.io.estop.negate === null ? 'notSet' : def.io.estop.negate ? 'activeLow' : 'activeHigh') })} actions={<ControllerHelp text={t('estopSummary')} />}>
          <PinField
            name={controlText('ControllerArea.text014')} testId="machine-def-controller-estop-pin" value={def.io.estop}
            problem={pinProblem('e-stop')} polarityBox={polarityBoxFor('io.estop')} onChange={pin => patchIoPin('estop', pin)}
          />
        </Section>
      )}

      {unsent.catalogued && (
        <Section testId="machine-def-controller-faults" caption={controlText('ControllerArea.text015')} summary={t('faultsSummary', { on: faultsOn, all: FAULT_SIGNAL_ROWS.length })}>
          <div className="ui2-machine-actions">
            <Button kind="momentary" testId="machine-def-controller-faults-link" label={controlText('ControllerArea.text016')} onPress={() => setSection('allSettings')} />
          </div>
        </Section>
      )}

      {faultInputs}
      </div>
      <div className="ui2-controller-column">

      {unsent.catalogued && (
        <Section testId="machine-def-controller-trajectory" caption={controlText('ControllerArea.text017')} summary={t('trajectoryValues', { cv: unsent.read('Generalsettings.Constantvelocitymode') ?? t('notSet'), lookahead: unsent.read('Generalsettings.Lookaheadlines') ?? t('notSet') })} actions={<ControllerHelp text={t('trajectorySummary')} />}>
          <div className="ui2-machine-legacy ui2-machine-legacy-trajectory">
            {TRAJECTORY_BASIC_FIELDS.map(([label, key]) => <GeneralNotSent key={key} label={label} settingKey={key} settings={unsent} unitsInside />)}
          </div>
        </Section>
      )}

      <SegmentMergingSection {...state} />

      <Section
        testId="machine-def-builtin-commands" caption={controlText('BuiltinCommandsSection.text007')}
        summary={controller ? t('commandCounts', { defaults: BUILTIN_IDS.length - customCommands, overrides: customCommands }) : controlText('ControllerArea.text010')}
        actions={<ControllerHelp text={controller ? t('commandsSummaryFor', { controller: controllerDisplayName(controller) }) : t('commandsSummary')} />}
      >
        <div className="ui2-machine-rows" data-drives-this-app="">
          {BUILTIN_IDS.map(id => <CommandRow key={`${draft.id}:${controller ?? 'none'}:${id}`} machineId={draft.id} controller={controller} action={id} />)}
        </div>
        <div className="ui2-machine-actions">
          <Button kind="momentary" icon="plus" testId="machine-def-builtin-commands-macros" label={controlText('BuiltinCommandsSection.text008').trim()} onPress={() => setMacros(true)} />
        </div>
        <MacroEditor open={macros} onClose={() => setMacros(false)} />
      </Section>

      <div className="ui2-machine-actions">
        <Button kind="momentary" testId="machine-def-controller-walkthrough" label={controlText('ControllerArea.text020')} hint={t('walkthroughHint')} onPress={onWalkthrough} />
      </div>
      </div>
    </div>
  )
}
