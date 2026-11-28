// WO-3298 (UI M2 W2-5a): what Control adds to the New UI through the workspace registry (WO-3306):
// one command per Control view, so command search, shortcuts and other lanes reach a view by id
// (control.view.offsets ...). Each does exactly what the view tab does. The registry collects this
// file by its name.
import { READY, type CommandSpec } from '../../commands/types'
import type { MessageKey } from '../../notices/types'
import { CONTROL_VIEWS, useControlView, type ControlViewId } from '../../store/slices/control'
import type { WorkspaceRegistration } from '../registry'

/** The view tabs' own words (ControlTransportBar's view strip). */
const VIEW_LABEL = {
  main: 'control-screens-not-probing:ControlTransportBar.text039',
  offsets: 'control-screens-not-probing:ControlTransportBar.text040',
  tools: 'control-screens-not-probing:ControlTransportBar.text041',
  probing: 'control-screens-not-probing:ControlTransportBar.text042',
  routines: 'control-screens-not-probing:ControlTransportBar.text043',
  machine: 'control-screens-not-probing:ControlTransportBar.text044',
} as const satisfies Record<ControlViewId, MessageKey>

export const CONTROL_VIEW_COMMANDS: readonly CommandSpec[] = CONTROL_VIEWS.map(view => ({
  id: `control.view.${view}` as const,
  labelKey: VIEW_LABEL[view],
  place: 'control' as const,
  group: 'view',
  kind: 'choice' as const,
  availability: () => READY,
  run: () => useControlView.getState().setView(view),
  isOn: () => useControlView.getState().view === view,
}))

export const registration: WorkspaceRegistration = {
  owner: 'control',
  commands: CONTROL_VIEW_COMMANDS,
}
