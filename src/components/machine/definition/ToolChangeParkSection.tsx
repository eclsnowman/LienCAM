import { textFor, useText } from '../../../i18n'
const controlText = textFor('control-screens-not-probing')

import { useCamStore } from '../../../store'
import { parkCarrierMachine, saveParkMachineRecord } from '../../../store/machineActionsStore'
import { parsePositionMacroBody, withMacroToolChangeFlag } from '../../../types'

/** The owner 11-20 ("a setting, not a run-screen control"): which position macro the guided and
 *  automatic tool change parks at. The same stored flag the Macros panel's TC chip set
 *  (`usedForToolChange`, at most one macro), written the same way - straight to the machine
 *  record - so the change takes effect at once, as the chip's did. */
export function ToolChangeParkSection() {
  useText('control-screens-not-probing')
  const machine = useCamStore(parkCarrierMachine)
  const positions = (machine.macros ?? []).filter((m) => parsePositionMacroBody(m.body) !== null)
  const current = positions.find((m) => m.usedForToolChange)?.id ?? ''
  return (
    // LienCAM's own record, acted on by the tool change, never sent to the controller.
    <div data-testid="machine-def-toolchange-park" data-drives-this-app="" style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
      <strong style={{ fontSize: 'var(--font-size-sm)' }}>{controlText('ToolChangeParkSection.label')}</strong>
      <select
        className="mform-input"
        style={{ width: 'auto', minWidth: 160, maxWidth: 320 }}
        data-testid="machine-def-toolchange-park-select"
        aria-label={controlText('ToolChangeParkSection.label')}
        value={current}
        onChange={(e) => {
          const id = e.target.value
          saveParkMachineRecord(withMacroToolChangeFlag(parkCarrierMachine(useCamStore.getState()), id, id !== ''))
        }}
      >
        <option value="">{controlText('ToolChangeParkSection.none')}</option>
        {positions.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
      </select>
    </div>
  )
}
