// M3 B1: what the classic Parts tree did to a 2D part's layers and loops, and to a model, from the
// right-click menu (no lost functionality): New layer on a 2D part; on a layer Edit in Sketch,
// Convert to model, Rename, Colour, Lock / Unlock and Delete; on a loop Rename and Move to layer ▸;
// on a model Rename model and Delete model; Choose body split on a combined STEP part. Each entry
// runs the store action and the view refresh the classic tree ran.
import { planStockOnly } from '../model/partDestination'
import { useCamStore } from '../../store'
import { cleanupGeometryResources, getViewport, NEW_LAYER_COLOUR, owningModelItemId, selectPart } from '../../store/slices/setup'
import { textFor } from '../../i18n'
import type { MessageKey } from '../../notices/types'
import type { ImportedGeometry, Layer2D } from '../../types'
import type { ObjectCommandContext, ObjectCommandSpec } from '../registry/types'
import { revealPartTreeRow } from './folderCommands'
import { menuKey, partGeometry } from '../context-menu/targets'
import { design } from '../context-menu/editPart'
import { renaming } from './rename'

const store = () => useCamStore.getState()

/** The view calls a layer change needs (the viewport publishes them; the classic tree used the same). */
interface LayerViewport {
  rebuild2DGeometry?(id: string, loops: unknown, layers: unknown): void
  setPartProjectedLoops?(id: string, loops: unknown, layers: unknown): void
  add2DGeometry?(id: string, loops: unknown, layers: unknown, pos: unknown, rot: unknown): void
}
const view = (): LayerViewport | null => getViewport() as LayerViewport | null
const shell = (key: string): MessageKey => `app-shell-settings-menus:${key}` as MessageKey
const b1 = (key: string): MessageKey => `ui2-setup-tree.m3b1:${key}` as MessageKey
const shellWord = (key: string, params?: Record<string, string | number>): string =>
  (textFor('app-shell-settings-menus') as (k: string, p?: Record<string, string | number>) => string)(key, params)

const geometry = (id: string): ImportedGeometry | undefined => store().project.geometry.find(g => g.id === id)
const sketchFormat = (g: ImportedGeometry): boolean => g.format === 'dxf' || g.format === 'svg' || g.format === 'sketch'

/** The layer a menu is on, and its part. */
function layerOf(ctx: ObjectCommandContext): { geo: ImportedGeometry; layer: Layer2D } | null {
  if (ctx.target.kind !== 'part-layer') return null
  const geo = geometry(ctx.target.geometryId)
  const layer = geo?.layers2d?.find(l => l.id === (ctx.target as { layerId: string }).layerId)
  return geo && layer ? { geo, layer } : null
}

/** A layer whose sketch can be edited: a 2D part's own layer, not a projection, not locked. */
const sketchEditable = (geo: ImportedGeometry, layer: Layer2D): boolean => sketchFormat(geo) && !layer.projectionPlane && !layer.locked

/** Redraw a 2D part (or the loops projected on a mesh) after its layers or loops change. */
export function redraw(geoId: string): void {
  const g = geometry(geoId)
  if (!g) return
  const vp = view()
  if (g.format === 'stl') vp?.setPartProjectedLoops?.(g.id, g.loops ?? [], g.layers2d ?? [])
  else vp?.rebuild2DGeometry?.(g.id, g.loops, g.layers2d)
}

/** The system colour picker, opened from a menu entry (a press is a user gesture, so it may open). */
export const colourPicker = {
  pick(initial: string, onPick: (colour: string) => void, anchor?: Element | null): void {
    const input = document.createElement('input')
    input.type = 'color'
    input.value = initial
    input.setAttribute('data-testid', 'layer-colour-input')
    input.style.position = 'fixed'
    // review A-25: the browser opens its colour picker at the input, so the input sits under the
    // layer's row (it was at the window's top-left corner, so the picker covered the app bar)
    const at = anchor?.getBoundingClientRect()
    if (at) { input.style.left = `${Math.round(at.left)}px`; input.style.top = `${Math.round(at.bottom)}px` }
    input.style.opacity = '0'
    input.style.pointerEvents = 'none'
    document.body.appendChild(input)
    const done = () => { input.remove() }
    input.addEventListener('change', () => { onPick(input.value); done() })
    input.addEventListener('blur', () => { window.setTimeout(done, 0) })
    input.click()
  },
}

export function newLayer(geoId: string): void {
  const g = geometry(geoId)
  if (!g) return
  const layer: Layer2D = { id: crypto.randomUUID(), name: shellWord('DesignTree.layer', { value: (g.layers2d?.length ?? 0) + 1 }), color: NEW_LAYER_COLOUR, visible: true }
  store().addGeometryLayer(g.id, layer)
  revealPartTreeRow(`part:${g.id}`)
  renaming.start(`layer:${g.id}:${layer.id}`)
}

export function deleteLayer(geoId: string, layerId: string): void {
  // one undo step brings the layer back, as in the classic tree
  store().pushHistory()
  store().deleteGeometryLayer(geoId, layerId)
  const g = geometry(geoId)
  if (g && g.format !== 'stl') view()?.add2DGeometry?.(g.id, g.loops, g.layers2d, g.position, g.rotation)
  else redraw(geoId)
}

export async function convertToModel(geoId: string, layerId: string): Promise<void> {
  const s = store()
  const preview = s.promoteSketchPreview(layerId, geoId)
  if (!preview.eligible) return
  const ok = await s.requestConfirm({
    title: shellWord('DesignTree.convertSketchToModel'),
    body: preview.opNames.length > 0
      ? shellWord('DesignTree.convertSketchWithOperations', { names: preview.opNames.join(', ') })
      : shellWord('DesignTree.itBecomesTheNewModelSBaseSketchAnd'),
    confirmLabel: shellWord('DesignTree.convertToModel'),
    cancelLabel: shellWord('DesignTree.cancel'),
  })
  if (!ok) return
  // a new part joins a stock (route 9): the model keeps the stock its drawing was in
  const from = store().project.geometry.find(g => g.id === geoId)?.stockId
  const done = await store().promoteSketchLayerToModel(layerId, geoId)
  if (done.ok && done.itemId !== undefined && from !== undefined) planStockOnly(done.itemId, from)
}

/** The model a part row stands for (a model's body or an empty model). */
function modelOf(ctx: ObjectCommandContext): { id: string; name: string } | null {
  if (ctx.target.kind !== 'part' || ctx.target.partKind !== 'model-item') return null
  const id = ctx.target.partId
  const item = store().project.modelItems?.find(m => m.id === id)
  return item ? { id: item.id, name: item.name } : null
}

export async function deleteModel(itemId: string): Promise<void> {
  const s = store()
  const item = s.project.modelItems?.find(m => m.id === itemId)
  if (!item) return
  const dependents = s.project.geometry.filter(g => owningModelItemId(g) === item.id)
  const n = dependents.length
  const ok = await s.requestConfirm({
    title: shellWord('DesignTree.deleteModelItem', { name: item.name }),
    body: n > 0 ? shellWord('DesignTree.deleteModelDependents', { count: n, names: dependents.map(g => g.name).join(', ') }) : shellWord('DesignTree.itIsEmpty'),
    confirmLabel: shellWord('DesignTree.delete2'),
    cancelLabel: shellWord('DesignTree.cancel'),
    tone: 'danger',
  })
  if (!ok) return
  for (const g of dependents) cleanupGeometryResources(g)
  if (dependents.some(g => g.id === store().viewer.selectedGeometryId)) selectPart(null)
  store().removeModelItem(item.id)
}

const loopOf = (ctx: ObjectCommandContext) => {
  if (ctx.target.kind !== 'part-loop') return null
  const geo = geometry(ctx.target.geometryId)
  const loop = geo?.loops?.find(l => l.id === (ctx.target as { loopId: string }).loopId)
  return geo && loop ? { geo, loop } : null
}

export const LAYER_OBJECT_COMMANDS: readonly ObjectCommandSpec[] = [
  // ---- a 2D part
  {
    id: 'part.newLayer', labelKey: shell('DesignTree.addNewLayer'), icon: 'plus', appliesTo: ['part'], workspace: 'setup', section: 'more', order: 20,
    present: ctx => { const g = partGeometry(store().project, ctx.target); return g !== undefined && (g.format === 'dxf' || g.format === 'svg') },
    run: ctx => { const g = partGeometry(store().project, ctx.target); if (g) newLayer(g.id) },
  },
  {
    id: 'part.chooseBodySplit', labelKey: shell('TreeMenuLabels.chooseBodySplit'), appliesTo: ['part'], workspace: 'setup', section: 'act', order: 15,
    present: ctx => { const g = partGeometry(store().project, ctx.target); return g !== undefined && g.format === 'step' && (g.solidCount ?? 0) > 1 },
    run: ctx => { const g = partGeometry(store().project, ctx.target); if (g) void store().reopenMultiBodyImportChoice(g.id) },
  },

  // ---- a model (its body's row, or an empty model's row)
  {
    id: 'part.renameModel', labelKey: shell('TreeMenuLabels.renameModel'), icon: 'text', appliesTo: ['part'], workspace: 'setup', section: 'act', order: 11,
    present: ctx => modelOf(ctx) !== null,
    run: ctx => { const m = modelOf(ctx); if (m) { revealPartTreeRow(); renaming.start(`model-item:${m.id}`) } },
  },
  {
    id: 'part.deleteModel', labelKey: shell('TreeMenuLabels.deleteModel'), icon: 'close', appliesTo: ['part'], workspace: 'setup', section: 'remove', order: 20, danger: true,
    present: ctx => modelOf(ctx) !== null,
    run: async ctx => { const m = modelOf(ctx); if (m) await deleteModel(m.id) },
  },

  // ---- a layer
  {
    // one part editor: a layer is edited in its part, like every other sketch
    id: 'layer.editInSketch', labelKey: menuKey('editInDesign'), icon: 'model-switch', appliesTo: ['part-layer'], workspace: 'setup', section: 'act', order: 10,
    present: ctx => { const l = layerOf(ctx); return l !== null && sketchEditable(l.geo, l.layer) && design.canEditPart({ partId: l.geo.id, partKind: 'geometry' }) },
    run: ctx => { const l = layerOf(ctx); if (l) design.editPart({ partId: l.geo.id, partKind: 'geometry' }) },
  },
  {
    id: 'layer.convertToModel', labelKey: shell('TreeMenuLabels.convertToModel'), icon: 'model-switch', appliesTo: ['part-layer'], workspace: 'setup', section: 'act', order: 15,
    present: ctx => { const l = layerOf(ctx); return l !== null && sketchEditable(l.geo, l.layer) },
    run: async ctx => { const l = layerOf(ctx); if (l) await convertToModel(l.geo.id, l.layer.id) },
  },
  {
    id: 'layer.rename', labelKey: shell('DesignTree.renameLayer'), appliesTo: ['part-layer'], workspace: 'setup', section: 'act', order: 20,
    run: ctx => { const l = layerOf(ctx); if (l) { revealPartTreeRow(`part:${l.geo.id}`); renaming.start(`layer:${l.geo.id}:${l.layer.id}`) } },
  },
  {
    id: 'layer.colour', labelKey: b1('layerColour'), appliesTo: ['part-layer'], workspace: 'setup', section: 'act', order: 25,
    run: ctx => {
      const l = layerOf(ctx)
      if (!l) return
      const { geo, layer } = l
      const row = document.querySelector(`[data-testid="browser-row-layer:${geo.id}:${layer.id}"]`)
      colourPicker.pick(layer.color, color => { store().updateGeometryLayer(geo.id, layer.id, { color }); redraw(geo.id) }, row)
    },
  },
  {
    id: 'layer.lock', labelKey: shell('DesignTree.lockLayer'), appliesTo: ['part-layer'], workspace: 'setup', section: 'act', order: 30,
    present: ctx => layerOf(ctx)?.layer.locked !== true,
    run: ctx => { const l = layerOf(ctx); if (l) store().updateGeometryLayer(l.geo.id, l.layer.id, { locked: true }) },
  },
  {
    id: 'layer.unlock', labelKey: shell('DesignTree.unlockLayer'), appliesTo: ['part-layer'], workspace: 'setup', section: 'act', order: 30,
    present: ctx => layerOf(ctx)?.layer.locked === true,
    run: ctx => { const l = layerOf(ctx); if (l) store().updateGeometryLayer(l.geo.id, l.layer.id, { locked: false }) },
  },
  {
    id: 'layer.newLayer', labelKey: shell('DesignTree.addNewLayer'), icon: 'plus', appliesTo: ['part-layer'], workspace: 'setup', section: 'more', order: 10,
    present: ctx => { const l = layerOf(ctx); return l !== null && (l.geo.format === 'dxf' || l.geo.format === 'svg') },
    run: ctx => { const l = layerOf(ctx); if (l) newLayer(l.geo.id) },
  },
  {
    id: 'layer.delete', labelKey: shell('DesignTree.deleteLayer'), icon: 'close', appliesTo: ['part-layer'], workspace: 'setup', section: 'remove', order: 10, danger: true,
    run: ctx => { const l = layerOf(ctx); if (l) deleteLayer(l.geo.id, l.layer.id) },
  },

  // ---- a loop of a layer
  {
    id: 'loop.rename', labelKey: shell('DesignTree.renameLoop'), appliesTo: ['part-loop'], workspace: 'setup', section: 'act', order: 10,
    run: ctx => { const l = loopOf(ctx); if (l) renaming.start(`loop:${l.geo.id}:${l.loop.id}`) },
  },
  {
    id: 'loop.moveToLayer', labelKey: shell('DesignTree.moveToLayer'), appliesTo: ['part-loop'], workspace: 'setup', section: 'act', order: 20,
    submenu: ctx => {
      const l = loopOf(ctx)
      if (!l) return []
      return (l.geo.layers2d ?? []).filter(x => x.id !== l.loop.layerId).map(x => ({
        id: x.id, label: x.name,
        run: () => { store().moveLoopToLayer(l.geo.id, l.loop.id, x.id); redraw(l.geo.id) },
      }))
    },
    run: () => {},
  },
]
