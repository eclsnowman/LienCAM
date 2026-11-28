// WO-3302: the Holders view: the holder's profile drawn from its segment stack, and the Holder
// card (identity and the segment table). Holder edits write through to the store at once, as in
// the shipped library, so the editor and the 3D assembly stay in step.
import { Button, Card, NumberField, Section } from '../../components/kit'
import { useText } from '../../i18n'
import { buildHolderProfile } from '../../lib/tool/toolProfile'
import type { HolderSegment, ToolHolder } from '../../types'
import { NumRow, TextRow } from './fields'
import type { ToolLibraryVm } from './useToolLibrary'

const W = 160
const H = 220

/** The segment stack as a silhouette, tool side at the bottom. */
function HolderDrawing({ holder }: { holder: ToolHolder }) {
  const own = useText('ui2-tool-library.wo3302')
  const vertices = buildHolderProfile(holder)
  if (vertices.length < 2) return <p className="tl-hint">{own('noSegments')}</p>
  const maxR = Math.max(...vertices.map(v => v.r), 1)
  const maxZ = Math.max(...vertices.map(v => v.z), 1)
  // One scale preserves the physical aspect ratio while fitting both axes.
  const scale = Math.min((W / 2 - 8) / maxR, (H - 16) / maxZ)
  const px = (r: number) => r * scale
  const py = (z: number) => H - 8 - z * scale
  const right = vertices.map(v => `${W / 2 + px(v.r)},${py(v.z)}`)
  const left = [...vertices].reverse().map(v => `${W / 2 - px(v.r)},${py(v.z)}`)
  return (
    <svg className="tl-holder-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={holder.name}>
      <polygon points={[...right, ...left].join(' ')} className="tl-holder-shape" />
    </svg>
  )
}

export function HolderCentre({ vm }: { vm: ToolLibraryVm }) {
  const own = useText('ui2-tool-library.wo3302')
  const h = vm.selectedHolder
  return (
    <Card testId="tl-centre" title={h ? h.name : own('holderCard')}>
      <div className="tl-centre-body tl-holder-centre">
        {h ? <HolderDrawing holder={h} /> : <p className="tl-hint">{own('holderEmpty')}</p>}
      </div>
    </Card>
  )
}

export function HolderCard({ vm }: { vm: ToolLibraryVm }) {
  const own = useText('ui2-tool-library.wo3302')
  const w = useText('setup-stock-tools-machine-post')
  const h = vm.selectedHolder
  if (!h) return <Card testId="tl-holder-card" title={own('holderCard')}><div className="tl-empty"><p>{own('holderEmpty')}</p></div></Card>
  const patchSegment = (i: number, updates: Partial<HolderSegment>) =>
    vm.patchHolder({ segments: h.segments.map((s, j) => (j === i ? { ...s, ...updates } : s)) })
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir
    if (j < 0 || j >= h.segments.length) return
    const segments = [...h.segments]
    ;[segments[i], segments[j]] = [segments[j], segments[i]]
    vm.patchHolder({ segments })
  }
  const addSegment = () => {
    const last = h.segments[h.segments.length - 1]
    const lower = last ? last.upperDiameter : 10
    vm.patchHolder({ segments: [...h.segments, { height: 10, lowerDiameter: lower, upperDiameter: lower }] })
  }
  return (
    <Card testId="tl-holder-card" title={own('holderCard')}>
      <Section caption={w('ToolLibraryModal.identity')} summary={h.name}>
        <TextRow id="h-name" testId="tl-h-name" label={w('ToolLibraryModal.name')} value={h.name} onChange={v => vm.patchHolder({ name: v })} />
        <TextRow id="h-vendor" label={w('ToolLibraryModal.vendor')} value={h.vendor ?? ''} placeholder={w('ToolLibraryModal.e_g_er20')} onChange={v => vm.patchHolder({ vendor: v })} />
        <TextRow id="h-productId" label={w('ToolLibraryModal.product_id')} value={h.productId ?? ''} onChange={v => vm.patchHolder({ productId: v })} />
        <NumRow id="h-gauge" label={w('ToolLibraryModal.gauge_length')} value={h.gaugeLength ?? 0} quantity="length" min={0} step={1} onChange={v => v !== null && vm.patchHolder({ gaugeLength: v })} />
      </Section>
      <Section caption={w('ToolLibraryModal.segments_bottom_tool_side_up')} summary={String(h.segments.length)}>
        {h.segments.map((seg, i) => (
          <div key={i} className="tl-seg" data-testid={`tl-h-seg-${i}`}>
            <NumberField testId={`tl-h-seg-${i}-height`} ariaLabel={`${w('ToolLibraryModal.height')} ${i + 1}`} value={seg.height} quantity="length" min={0} step={1} onChange={v => v !== null && patchSegment(i, { height: v })} />
            <NumberField testId={`tl-h-seg-${i}-lower`} ariaLabel={`${w('ToolLibraryModal.lower_od')} ${i + 1}`} value={seg.lowerDiameter} quantity="length" diameter min={0} step={0.5} onChange={v => v !== null && patchSegment(i, { lowerDiameter: v })} />
            <NumberField testId={`tl-h-seg-${i}-upper`} ariaLabel={`${w('ToolLibraryModal.upper_od')} ${i + 1}`} value={seg.upperDiameter} quantity="length" diameter min={0} step={0.5} onChange={v => v !== null && patchSegment(i, { upperDiameter: v })} />
            <Button kind="momentary" form="small" testId={`tl-h-seg-${i}-up`} label={own('moveUp')} onPress={() => move(i, -1)} />
            <Button kind="momentary" form="small" testId={`tl-h-seg-${i}-down`} label={own('moveDown')} onPress={() => move(i, 1)} />
            <Button kind="momentary" form="small" testId={`tl-h-seg-${i}-remove`} label={own('removeSegment')} onPress={() => vm.patchHolder({ segments: h.segments.filter((_, j) => j !== i) })} />
          </div>
        ))}
        <Button kind="momentary" form="small" testId="tl-h-add-segment" label={w('ToolLibraryModal.add_segment')} onPress={addSegment} />
      </Section>
    </Card>
  )
}
