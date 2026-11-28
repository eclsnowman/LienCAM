// M3-B6: a body's menu, the shipped Bodies list's actions (Show in CAM, colour, isolate, Export,
// Dispose), each with its hover line. One list for the Bodies row's "..." and the part view's
// right-click on a selected body.
import type { useText } from '../../i18n'
import type { ContextMenuItem } from '../../components/kit'
import type { BodyRow, ModelActions } from './modelPort'

type Text = ReturnType<typeof useText>

/** The colour picker the shipped Bodies list's swatch opened, from a menu entry. */
export function pickColour(current: string | undefined, apply: (hex: string) => void): void {
  document.querySelector('[data-testid="model-body-colour-input"]')?.remove()
  const input = document.createElement('input')
  input.type = 'color'
  if (current !== undefined) input.value = current
  input.hidden = true
  input.dataset.testid = 'model-body-colour-input'
  input.addEventListener('change', () => { apply(input.value); input.remove() })
  input.addEventListener('cancel', () => input.remove())
  document.body.appendChild(input)
  input.click()
}

/** The body's entries; each is drawn only when the runtime has its action. */
export function bodyMenuItems(b: BodyRow, act: ModelActions, wb: Text, own: Text): ContextMenuItem[] {
  const items: ContextMenuItem[] = []
  if (b.inCam === true && act.showBodyInCam !== undefined) items.push({ id: 'show-in-cam', label: wb('TreeContextMenu.showInCAM'), hint: own('bodyShowInCamTip'), run: () => act.showBodyInCam?.(b.id) })
  if (act.setBodyColor !== undefined) items.push({ id: 'colour', label: own('bodyColour'), hint: own('bodyColourTip'), run: () => pickColour(b.color, hex => act.setBodyColor?.(b.id, hex)) })
  if (act.isolateBody !== undefined) items.push({ id: 'isolate', label: wb('FeatureTree.isolate'), hint: own('bodyIsolateTip'), run: () => act.isolateBody?.(b.id) })
  if (act.exportModel !== undefined) items.push({ id: 'export', label: wb('TreeContextMenu.export'), hint: own('bodyExportTip'), run: () => act.exportModel?.() })
  if (act.disposeBody !== undefined) items.push({ id: 'dispose', label: wb('BodyListPanel.dispose', { name: b.name }), hint: own('bodyDisposeTip'), band: 'remove', danger: true, run: () => act.disposeBody?.(b.id) })
  return items
}
