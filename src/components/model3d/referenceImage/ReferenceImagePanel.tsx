import { useText } from '../../../i18n'
import { Toggle } from '../../kit'
import { useContext, type ReactNode } from 'react'
import { InModeCardContext } from '../runtime/modeSlot'
import { ReferenceImageCard } from './ReferenceImageCard'
import { Image } from '../../modals/modalIcons'
import type { ReferenceImagePayload } from '../../../referenceImage/referenceImage'
import { DockedPanel } from '../workbench/DockedPanel'
import { SliderRow } from '../relief/ReliefPanel'
import { NumericInput } from '../../ui/NumericInput'
import { fmtDim, parseDimToMm, unitLabel, type Units } from '../../../lib/ui/unitFormat'

export function ReferenceImagePanel({ payload, units, embedded, visibility, onPlace, onOpacity, onRename, onCalibrate, onToggleLock, onClose, onMove }: { payload: ReferenceImagePayload; units: Units; embedded?: boolean; visibility?: ReactNode; onMove?(): void; onPlace(patch: Partial<ReferenceImagePayload>): void; onOpacity(value: number): void; onRename(name: string): void; onCalibrate(): void; onToggleLock(): void; onClose(): void }) {
  const workbenchText = useText('sketch-and-model-workbench')
  // the New UI's Properties card: one kit card, as Form and Relief draw there
  const inCard = useContext(InModeCardContext)
  if (inCard && !embedded) return <ReferenceImageCard payload={payload} onPlace={onPlace} onOpacity={onOpacity} onRename={onRename}
    onCalibrate={onCalibrate} onToggleLock={onToggleLock} onClose={onClose} onMove={onMove} />
  const fields = <>
    {visibility}
    <div className="relief-row">
      <label className="relief-row-label" htmlFor="reference-image-name">{workbenchText('ReferenceImagePanel.name')}</label>
      <input key={payload.name} id="reference-image-name" aria-label={workbenchText('ReferenceImagePanel.referenceImageName')} defaultValue={payload.name}
        style={{ flex: 1, minWidth: 0 }} onBlur={(e) => onRename(e.target.value.trim() || payload.image.fileName)}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
    </div>
    <SliderRow label={workbenchText('ReferenceImagePanel.opacity')} testId="reference-image-opacity" value={payload.opacity * 100}
      min={0} max={100} step={1} decimals={0} unit="%" tooltip={workbenchText('ReferenceImagePanel.pictureOpacity0To100')}
      onChange={(n) => onOpacity(n / 100)} />
    <div className="relief-row"><span className="relief-row-label">{workbenchText('ReferenceImagePanel.width')}</span>
      <output data-testid="reference-image-width">{fmtDim(payload.widthMm, units)} {unitLabel(units)}</output>
    </div>
    {(['x', 'y'] as const).map((axis) => <div className="relief-row" key={axis}>
      <span className="relief-row-label">{axis.toUpperCase()}</span>
      {/* Display precision belongs at the field edge; the saved/preview center retains full precision. */}
      <NumericInput ariaLabel={axis.toUpperCase()} value={parseDimToMm(fmtDim(payload.center?.[axis] ?? 0, units), units)} units={units}
        onChange={(value) => onPlace({ center: { x: payload.center?.x ?? 0, y: payload.center?.y ?? 0, [axis]: value } })} />
      <span>{unitLabel(units)}</span>
    </div>)}
    <div className="relief-row">
      <span className="relief-row-label">{workbenchText('ReferenceImagePanel.angle')}</span>
      <NumericInput ariaLabel={workbenchText('ReferenceImagePanel.angle')} value={payload.angleDeg ?? 0} onChange={(angleDeg) => onPlace({ angleDeg })} />
      <span>{workbenchText('ReferenceImagePanel.deg')}</span>
    </div>
    <div className="relief-row"><Toggle inputTestId="reference-image-flip-horizontal" ariaLabel={workbenchText('ReferenceImagePanel.flipHorizontal')} label={workbenchText('ReferenceImagePanel.flipHorizontal')}
      on={payload.flipHorizontal === true} onChange={() => onPlace({ flipHorizontal: !payload.flipHorizontal })} /></div>
    <div className="relief-row"><Toggle inputTestId="reference-image-flip-vertical" ariaLabel={workbenchText('ReferenceImagePanel.flipVertical')} label={workbenchText('ReferenceImagePanel.flipVertical')}
      on={payload.flipVertical === true} onChange={() => onPlace({ flipVertical: !payload.flipVertical })} /></div>
    {!payload.scaleLocked && <button type="button" className="modal-btn modal-btn-ghost" data-testid="reference-image-calibrate" onClick={onCalibrate}>{workbenchText('ReferenceImagePanel.calibrate')}</button>}
    <div className="relief-row">
      <Toggle inputTestId="reference-image-lock-scale" ariaLabel={workbenchText('ReferenceImagePanel.lockScale')} label={workbenchText('ReferenceImagePanel.lockScale')}
        on={payload.scaleLocked === true} onChange={() => onToggleLock()} /></div>
  </>
  if (embedded) return <section className="reference-image2d-panel" data-testid="reference-image-palette" aria-label={workbenchText('ReferenceImagePanel.referenceImage', { name: String(payload.name) })}>
    <div className="sketch-section-heading">{workbenchText('ReferenceImagePanel.referenceImage', { name: String((payload.name) ?? '') })}</div>
    {fields}
    <button type="button" className="sketch-header-toggle" data-testid="reference-image-close" onClick={onClose}>{workbenchText('ReferenceImagePanel.closeReferenceImage')}</button>
  </section>
  return <DockedPanel id="reference-image" testId="reference-image-palette" title={workbenchText('ReferenceImagePanel.referenceImage', { name: String(payload.name) })}
    icon={<Image size={16} />} width={300} onClose={onClose} closeLabel={workbenchText('ReferenceImagePanel.closeReferenceImage')}
    closeTestId="reference-image-close" className="relief-palette-shell" footer={null}>{fields}</DockedPanel>
}
