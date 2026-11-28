// WO-3302: the window centre: the live dimensioned tool drawing, drawn from the draft as it is
// edited (not the saved tool), and the tool's cutting data and holder beside it.
import { Card, PropRow } from '../../components/kit'
import { useText } from '../../i18n'
import { units } from '../../lib/units'
import { derivedCutting, toolSubline } from './model'
import { ToolDrawing } from './ToolDrawing'
import type { ToolLibraryVm } from './useToolLibrary'

export function Centre({ vm }: { vm: ToolLibraryVm }) {
  const own = useText('ui2-tool-library.wo3302')
  const w = useText('setup-stock-tools-machine-post')
  const d = vm.draft
  // M3 B11: with no tool chosen the centre does not repeat the Tool card's header and prompt
  if (!d) return <Card testId="tl-centre" title={own('centreEmpty')}><div className="tl-empty" /></Card>
  const feeds = d.feedsAndSpeeds?.default
  const derived = feeds ? derivedCutting(d, feeds) : null
  const holder = vm.holders.find(h => h.id === d.holderId)
  const stickout = d.lengthBelowHolder ?? Math.max(d.fluteLength, d.shoulderLength ?? 0)
  const title = `${d.toolNumber !== undefined ? `T${d.toolNumber} · ` : ''}${d.name}`
  return (
    <Card
      testId="tl-centre" title={title}
      tag={{ tone: 'neutral', label: toolSubline(d, own, w, true) }}
      status={vm.usedBy > 0 ? { tone: 'ok', label: own('usedBy', { count: vm.usedBy }) } : undefined}
    >
      <div className="tl-centre-body">
        <div
          className="tl-drawing" data-testid="tl-drawing"
          data-diameter={d.diameter} data-flute-length={d.fluteLength} data-overall-length={d.overallLength}
        >
          <ToolDrawing tool={d} />
        </div>
        <div className="tl-readout" data-testid="tl-readout">
          <p className="tl-subhead">{own('secCutting')}</p>
          {feeds && derived && (
            <>
              <PropRow label={own('rSpindle')}><span className="tl-value">{units.formatSpeed(feeds.rpm)}</span></PropRow>
              <PropRow label={own('rSurface')}><span className="tl-value">{units.format('none', derived.surfaceSpeed, { precision: 1 })}</span></PropRow>
              <PropRow label={own('rFeedPerTooth')}><span className="tl-value">{units.formatLength(derived.feedPerTooth, { precision: 4 })}</span></PropRow>
              <PropRow label={w('ToolLibraryModal.cutting_feed')}><span className="tl-value">{units.formatFeed(feeds.feedRate)}</span></PropRow>
              <PropRow label={w('ToolLibraryModal.ramp_feed')}><span className="tl-value">{units.formatFeed(feeds.rampFeedrate ?? feeds.feedRate * 0.5)}</span></PropRow>
              <PropRow label={own('rPlunge')}><span className="tl-value">{units.formatFeed(feeds.plungeRate)}</span></PropRow>
              <PropRow label={w('ToolLibraryModal.coolant')}><span className="tl-value">{feeds.coolant === 'vacuum' ? own('coolantVacuum') : w(`ToolLibraryModal.${feeds.coolant ?? 'none'}`)}</span></PropRow>
            </>
          )}
          <p className="tl-subhead">{w('ToolLibraryModal.holder_2')}</p>
          <PropRow label={holder ? holder.name : w('ToolLibraryModal.none')}>
            <span className="tl-value" data-testid="tl-readout-stickout">{own('stickoutValue', { value: units.formatLength(stickout, { withUnit: false, trim: true }) })}</span>
          </PropRow>
        </div>
      </div>
    </Card>
  )
}
