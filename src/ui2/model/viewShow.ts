// M3-B6: the Model rows of the Show card (Bodies, Sketches, Origin planes, Construction), through the
// registry's Show row API. Each reads the Model port and the runtime's origin-plane preference.
// M3-B2: and the view aids the shipped Display Mode flyout and Visibility panel had: zebra stripes,
// the curvature map, the camera's projection, and hide / isolate / show all.
import { useUiPrefs } from '../../store/uiPrefs'
import { useCamStore } from '../../store'
import { BASE_PLANE_NODE_IDS } from '../../doc'
import type { ShowRowRegistration } from '../registry'
import { modelPort, type ModelSnapshot } from './modelPort'
import { HideIsolateFold, ProjectionFold } from './viewShowFolds'

export interface ShowGroup {
  readonly id: 'bodies' | 'sketches' | 'planes' | 'construction'
  /** Every member's id and whether it is shown now. */
  readonly members: readonly { readonly id: string; readonly shown: boolean }[]
}

/** The Show card's groups, from the model: the bodies, the sketches, the origin planes and the
 *  construction geometry (the datums the model adds). A group with nothing in it is not listed. */
export function showGroups(snap: ModelSnapshot, hiddenGenesis: readonly string[]): readonly ShowGroup[] {
  const live = snap.features.filter(f => !f.rolledBack)
  const groups: ShowGroup[] = [
    { id: 'bodies', members: snap.bodies.map(b => ({ id: b.id, shown: b.visible })) },
    { id: 'sketches', members: live.filter(f => f.kind === 'sketch').map(f => ({ id: f.id, shown: !f.hidden })) },
    { id: 'planes', members: live.filter(f => BASE_PLANE_NODE_IDS.includes(f.id)).map(f => ({ id: f.id, shown: !hiddenGenesis.includes(f.id) })) },
    { id: 'construction', members: live.filter(f => f.kind === 'datum' && !f.genesis).map(f => ({ id: f.id, shown: !f.hidden })) },
  ]
  return groups.filter(g => g.members.length > 0)
}

/** A group is on while any member shows; a press hides every member, or shows every member when none shows. */
export function toggleGroup(group: ShowGroup): void {
  const show = !group.members.some(m => m.shown)
  const actions = modelPort().actions
  for (const m of group.members) {
    if (m.shown === show) continue
    if (group.id === 'bodies') actions.toggleBodyVisible?.(m.id)
    else if (group.id === 'planes') useUiPrefs.getState().toggleWorkbenchGenesisHidden(m.id)
    else actions.toggleHidden?.(m.id)
  }
}

const GROUP_LABEL = {
  bodies: 'ui2-model.wo3310:sectionBodies', sketches: 'ui2-model.wo3310:sectionSketches',
  planes: 'ui2-design.m3b6:showPlanes', construction: 'ui2-model.wo3310:sectionConstruction',
} as const

const GROUP_IDS = ['bodies', 'sketches', 'planes', 'construction'] as const

function currentGroups(): readonly ShowGroup[] {
  return showGroups(modelPort().snapshot(), useUiPrefs.getState().workbenchHiddenGenesisIds)
}

/** Model's rows of the Show card, through the registry's Show row API: listed while the model has
 *  something of that kind, lit while any of it shows, a press hides or shows all of it. */
export const MODEL_SHOW_ROWS: readonly ShowRowRegistration[] = GROUP_IDS.map((id, i) => ({
  id: `model-${id}`,
  workspace: 'model',
  order: (i + 1) * 100,
  group: 'view',
  labelKey: GROUP_LABEL[id],
  present: () => currentGroups().some(g => g.id === id),
  isOn: () => currentGroups().find(g => g.id === id)?.members.some(m => m.shown) ?? false,
  toggle: () => { const g = currentGroups().find(x => x.id === id); if (g) toggleGroup(g) },
}))


const display = () => modelPort().snapshot().display

/** The view aids (M3-B2): zebra stripes and the curvature map, lit while on; then the fold-out rows
 *  for the camera's projection and for hide and isolate (listed while there is something to act on). */
export const MODEL_VIEW_AID_ROWS: readonly ShowRowRegistration[] = [
  {
    id: 'model-grid', workspace: 'model', order: 450, group: 'view', labelKey: 'ui2-shell.wo3285:showGrid',
    isOn: s => s.viewer.showGrid,
    toggle: () => useCamStore.getState().toggleViewerFlag('showGrid'),
  },
  {
    id: 'model-zebra', workspace: 'model', order: 500, group: 'view', labelKey: 'ui2-shell.wo3285:showZebra',
    present: () => display() !== undefined,
    isOn: () => display()?.zebra === true,
    toggle: () => modelPort().actions.setDisplay?.({ zebra: display()?.zebra !== true }),
  },
  {
    id: 'model-curvature', workspace: 'model', order: 510, group: 'view', labelKey: 'ui2-shell.wo3285:showCurvature',
    present: () => display() !== undefined,
    isOn: () => display()?.curvature === true,
    toggle: () => modelPort().actions.setDisplay?.({ curvature: display()?.curvature !== true }),
  },
  {
    id: 'model-projection', workspace: 'model', order: 900, group: 'more', labelKey: 'ui2-shell.wo3285:showProjection',
    Fold: ProjectionFold, isOn: () => true, toggle: () => undefined,
  },
  {
    id: 'model-hide-isolate', workspace: 'model', order: 910, group: 'more', labelKey: 'ui2-shell.wo3285:showHideIsolate',
    Fold: HideIsolateFold,
    present: () => { const v = display()?.visibility; return v !== undefined && (v.faces > 0 || v.bodies > 0 || v.isolate || v.hidden) },
    isOn: () => true, toggle: () => undefined,
  },
]
