// WO-3301 (UI M2 W2-8): Form, Relief and Drawing as modes inside Model. A Modes group in the Model ribbon enters
// each; while a mode is active the ribbon shows only its groups and Exit (the registry draws Exit from the mode's
// exitLabelKey). There is no Form, Relief or Drawing tab. The Drawings section joins the Model Browser.
// Registered through the local stub of the WO-3306 contract; the one-line switch is the import below.
import type {
  BrowserSectionRegistration, ModeRegistration, RibbonGroupRegistration, WorkspaceRegistration,
} from '../registry'
import { formModePort } from '../../components/model3d/form/formModePort'
import { reliefModePort } from '../../components/model3d/relief/reliefModePort'
import { drawingsModelPort } from '../../components/model3d/drawing/drawingModePort'
import { MODE_COMMANDS } from './commands'
import { DrawingsSection } from './DrawingsSection'
import { ModeSync } from './ModeSync'
import { GROUPS_BY_MODE, commandIdOf, MODE_IDS, modeKey, type ModeId } from './toolTable'

const cap = (id: string) => `${id[0].toUpperCase()}${id.slice(1)}`

const modes: readonly ModeRegistration[] = [
  {
    // C2: one way out, last: Finish Form keeps the cage edits, Cancel drops them (as Sketch's Finish and Cancel).
    // A finish the session refuses leaves it active, and ModeSync puts the mode back.
    id: 'form', workspace: 'model', labelKey: modeKey('modeForm'),
    exitLabelKey: 'sketch-and-model-workbench:FormPanel.finishForm' as const, exitIcon: 'form-finish',
    onExit: () => { const s = formModePort.get(); if (s?.active === true) s.finish() },
    exitActions: [{ id: 'model.form.cancel', labelKey: 'sketch-and-model-workbench:FormPanel.cancel' as const, commandId: 'model.form.cancel' as const }],
    // one Finish (the owner 11-05): Cancel and Finish Form are on the Form card only
    cardExit: true,
  },
  {
    // C2 (as Form): Finish Relief keeps the relief, the way out drops it, so it reads Cancel
    id: 'relief', workspace: 'model', labelKey: modeKey('modeRelief'),
    exitLabelKey: 'sketch-and-model-workbench:SketchChrome.cancel' as const, exitIcon: 'relief-cancel',
    finishActions: [{ id: 'apply', labelKey: 'sketch-and-model-workbench:ReliefPanel.applyRelief', commandId: 'model.relief.apply' }],
    onExit: () => { const s = reliefModePort.get(); if (s?.active === true) s.cancel() },
    // one Finish (the owner 11-05): Cancel and Finish Relief are on the Relief card only
    cardExit: true,
  },
  {
    id: 'drawing', workspace: 'model', labelKey: modeKey('modeDrawing'), exitLabelKey: modeKey('exitDrawing'),
    onExit: () => { drawingsModelPort.get()?.close() },
  },
]

/** The mode's tool groups in the shipped rail's order. Its way out is the mode's one Exit group at the
 *  right end (spec 6.2, captioned "Exit"): Form's Finish Form then Cancel, Relief's Finish Relief then Cancel. */
function modeGroups(mode: ModeId): readonly RibbonGroupRegistration[] {
  return GROUPS_BY_MODE[mode].filter(g => g.tools.some(t => t.offered !== false)).map((g, i): RibbonGroupRegistration => ({
    id: `${mode}-${g.id}`, workspace: 'model', order: 100 + i * 10, captionKey: g.captionKey, mode,
    ...(g.menu === true ? { menu: true } : {}),
    actions: g.tools.filter(t => t.offered !== false)
      .map(t => ({ id: t.id, labelKey: t.labelKey, commandId: commandIdOf(mode, t.id), ...(t.form === undefined ? {} : { form: t.form }), ...(t.stack === undefined ? {} : { stack: t.stack }) })),
  }))
}

const modesGroup: RibbonGroupRegistration = {
  id: 'modes', workspace: 'model', order: 900, captionKey: modeKey('groupModes'),
  actions: MODE_IDS.map(id => ({ id, labelKey: modeKey(`mode${cap(id)}`), commandId: `model.enterMode.${id}` as const })),
}

const drawingsSection: BrowserSectionRegistration = {
  id: 'drawings', workspace: 'model', order: 800, titleKey: 'technical-drawings:entry.section', Component: DrawingsSection,
}

export const registration: WorkspaceRegistration = {
  owner: 'model-modes',
  ribbonGroups: [modesGroup, ...MODE_IDS.flatMap(modeGroups)],
  modes,
  browserSections: [drawingsSection],
  windows: [{ id: 'model-modes-sync', Component: ModeSync }],
  commands: MODE_COMMANDS,
}
