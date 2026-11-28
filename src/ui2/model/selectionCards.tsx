// P1-87 + P1-90 (the owner 11-22: "hover highlight and click-select on edges, faces and bodies always
// work"): with no tool or sketch open, the Properties card speaks for what is selected in Design. A
// face or edge the view's click picked is named, with the body it belongs to; a body picked in the
// Bodies list (or its step) is named, with its eye. Nothing selected: the part's own card, as before.
import { useText } from '../../i18n'
import { Card, PropRow, Section } from '../../components/kit'
import { useDesignPick, type DesignPick } from '../../store/designPick'
import { useModelActions, useModelSnapshot, type BodyRow } from './modelPort'
import { Eyed } from './sections'

/** What the Properties card shows for the selection: a face/edge pick, a body, or null (the part). */
export type DesignSelection =
  | { readonly kind: 'pick'; readonly pick: DesignPick; readonly body: BodyRow | undefined }
  | { readonly kind: 'body'; readonly body: BodyRow }

export function designSelectionOf(pick: DesignPick | null, selectedId: string | null, bodies: readonly BodyRow[]): DesignSelection | null {
  if (pick !== null) return { kind: 'pick', pick, body: bodies.find(b => b.id === pick.bodyId) }
  const body = selectedId === null ? undefined : bodies.find(b => b.id === selectedId)
  return body === undefined ? null : { kind: 'body', body }
}

/** The selection the card speaks for now, or null when nothing in Design is selected. */
export function useDesignSelection(): DesignSelection | null {
  const pick = useDesignPick(s => s.pick)
  const snap = useModelSnapshot()
  return designSelectionOf(pick, snap.selectedId, snap.bodies)
}

export function DesignSelectionCard({ selection }: { selection: DesignSelection }) {
  const t = useText('ui2-model.wo3310')
  const act = useModelActions()
  if (selection.kind === 'pick') {
    const { pick, body } = selection
    const title = pick.kind === 'face'
      ? (pick.count === 1 ? t('pickFace') : t('pickFaces', { count: pick.count }))
      : (pick.count === 1 ? t('pickEdge') : t('pickEdges', { count: pick.count }))
    return (
      <div className="ui2-model-card" data-testid="model-selection-card" data-kind={pick.kind}>
        <Card title={title} testId="model-selection">
          <Section caption={t('selectionBody')} testId="model-selection-section">
            <PropRow label={t('selectionBody')} testId="model-selection-body">{body?.name ?? '-'}</PropRow>
          </Section>
        </Card>
      </div>
    )
  }
  const { body } = selection
  return (
    <div className="ui2-model-card" data-testid="model-selection-card" data-kind="body">
      <Card title={body.name} testId="model-selection">
        <Section caption={t('selectionBody')} testId="model-selection-section">
          <PropRow label={t('selectionShown')} testId="model-selection-shown">
            {act.toggleBodyVisible === undefined
              ? (body.visible ? t('selectionYes') : t('selectionNo'))
              : <Eyed hidden={!body.visible} name={body.name} testId="model-selection-visible" onPress={() => act.toggleBodyVisible?.(body.id)} />}
          </PropRow>
        </Section>
      </Card>
    </div>
  )
}
