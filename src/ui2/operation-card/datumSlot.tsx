// WO-3388 slice 7: the Reference plane row of a Chamfer, Engrave or V-carve, with the window's
// Picked surface. The list holds the window's references; choosing Picked surface (or "Pick on
// part") arms a one-face pick in the view, and the face clicked becomes the reference (its solid,
// face and height, as the window's datum pick stores them). Until a face is picked the reference
// does not change, so the operation never holds a picked surface with nothing picked. Picking needs
// an imported solid; without one the list does not offer Picked surface.
import { useEffect, useState } from 'react'
import { Button, Select, WarnSign } from '../../components/kit'
import type { ParamDecl, ParamValue, StoredOperation } from '../../lib/opschema'
import { DATUM_KEY } from '../../lib/opschema/schemas/2d/shared'
import { resolveMessage, type MessageKey } from '../../notices'
import { useCamStore } from '../../store'
import { datumWcsZ, type PickedDatum } from '../../store/slices/cardDatumPick'
import { textFor } from '../../i18n'
import { pickableSolids, startDatumPick } from './facePick'

const AREA = 'ui2-operation-card.wo3295'
const word = (key: string, params?: Readonly<Record<string, string | number>>) => resolveMessage(`${AREA}:${key}` as MessageKey, params)
const dialogText = textFor('cam-operations-new-operation')
const PICKED = 'picked_plane'

const datumOf = (op: StoredOperation): PickedDatum | undefined => {
  const params = op.params !== null && typeof op.params === 'object' ? op.params as Record<string, unknown> : {}
  const geo = params.referencePlaneGeo as PickedDatum | undefined
  return geo && typeof geo.geoId === 'string' && typeof geo.localZ === 'number' ? geo : undefined
}

export function ReferencePlaneSlot({ op, decl, setupId, onChange }: {
  readonly op: StoredOperation; readonly decl: ParamDecl; readonly setupId: string
  onChange(key: string, value: ParamValue): void
}) {
  const solids = useCamStore(s => pickableSolids(s.project.geometry).length)
  const [armed, setArmed] = useState<(() => void) | null>(null)
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => () => armed?.(), [armed])
  const params = op.params !== null && typeof op.params === 'object' ? op.params as Record<string, unknown> : {}
  const current = typeof params.heightReference === 'string' ? params.heightReference : String(decl.default ?? '')
  const datum = current === PICKED ? datumOf(op) : undefined
  const offered = (decl.choices ?? []).filter(c => c.value !== PICKED || solids > 0 || current === PICKED)
  const arm = () => {
    setNote(null)
    const stop = startDatumPick(event => {
      if (event.kind === 'failed') { setNote(event.message); return }
      setArmed(null)
      setNote(null)
      onChange(DATUM_KEY, [{ ...event.datum }])
    })
    if (stop) setArmed(() => stop)
    else setNote(dialogText('NewOperationModalBody.The_viewport_face_picker_is_unavailable'))
  }
  const wcsZ = datum ? datumWcsZ(setupId, datum) : undefined
  return (
    <span className="opcard-datum" data-testid="operation-card-reference-plane">
      <Select
        ariaLabel={resolveMessage(decl.labelKey)} testId="opschema-params.heightReference" value={current}
        options={offered.map(c => ({ value: c.value, label: resolveMessage(c.labelKey) }))}
        onChange={v => { if (v === PICKED) arm(); else onChange('params.heightReference', v) }}
      />
      {solids > 0 && (armed
        ? <>
            <span className="opcard-note" role="status" data-tooltip={word('card.pickSurfaceArmed')}>{word('card.pickingFace')}</span>
            <Button kind="momentary" form="text" label={word('card.cancel')} testId="operation-card-datum-pick-cancel" onPress={() => setArmed(null)} />
          </>
        : <Button kind="momentary" form="text" icon="pointer" label={word('card.pickOnPart')} testId="operation-card-datum-pick-start" onPress={arm} />)}
      {current === PICKED && (
        <span className="opcard-note" data-testid="operation-card-datum-readout">
          {wcsZ !== undefined ? word('card.pickedSurfaceAt', { z: Math.round(wcsZ * 1000) / 1000 }) : word('card.pickedSurfaceNone')}
        </span>
      )}
      {note && <WarnSign tone="error" testId="operation-card-datum-pick-note" text={note} />}
    </span>
  )
}
