// M3 B8: the Work origin card's graphical picker, as the Edit Setup window drew it (the drive 10-31: the
// nine text buttons were not enjoyable to use). Three parts, each writing through the one setup form
// (useSetupForm), so they run the window's own handlers:
//   - the five ways to set the origin as an icon row, each with a tooltip;
//   - the stock seen from above with the nine origin points on it (corners, edge middles, centre), the
//     back and front named and the X / Y directions drawn; a point hovered or focused is lit on the stock in
//     the 3D view (the view's zero-point preview), and the picked one carries the view's WCS axes;
//   - the ORIGIN readout, X / Y / Z in the axis colours with tabular figures.
import { useEffect } from 'react'
import { Button, Tooltip } from '../../components/kit'
import { CORNER_DEFS, cornerToWorld, getVp, type useSetupForm } from '../../components/modals/useSetupForm'
import { useText } from '../../i18n'
import { units } from '../../lib/units'
import type { Availability } from '../../commands/types'

type Form = ReturnType<typeof useSetupForm>
export type OriginMode = 'corner' | 'snap' | 'bore' | 'manual' | 'gizmo'

const MODES = [
  { mode: 'corner', icon: 'work-origin', word: 'modeCorner', hint: 'hintOriginCorner' },
  { mode: 'snap', icon: 'c-coincident', word: 'modeSnap', hint: 'hintOriginSnap' },
  { mode: 'manual', icon: 'parameters', word: 'modeManual', hint: 'hintOriginManual' },
  { mode: 'gizmo', icon: 'move', word: 'modeGizmo', hint: 'hintOriginGizmo' },
  { mode: 'bore', icon: 'c-concentric', word: 'modeBore', hint: 'hintOriginBore' },
] as const

/** The five ways to set the origin. Gizmo pressed again ends dragging (back to Stock corner), as in the window. */
export function OriginModes({ form, held }: { form: Form; held: Availability | undefined }) {
  const w = useText('ui2-setup.m3b8')
  const { words, originMode } = form
  return (
    // M9: the box measures the card's width, so a narrow card (the compact Properties) can set the five in two rows
    <div className="ui2-origin-modesbox">
      <div className="ui2-origin-modes" role="radiogroup" aria-label={words('SetupModal.origin')} data-testid="setup-origin-mode">
        {MODES.map(m => {
          const on = originMode === m.mode
          const gizmoOn = m.mode === 'gizmo' && on
          return (
            <Button
              key={m.mode} kind="choice" form="big" icon={m.icon} testId={`setup-origin-mode-${m.mode}`}
              label={gizmoOn ? w('modeGizmoExit') : w(m.word)}
              hint={gizmoOn ? w('hintOriginGizmoExit') : w(m.hint)}
              selected={on} availability={held}
              onSelect={() => form.setOriginMode(gizmoOn ? 'corner' : m.mode)}
            />
          )
        })}
      </div>
    </div>
  )
}

/** The stock from above (its own proportions) with the nine origin points. The back is at the top, as in
 *  the window's grid; the picked point is filled. Hovering (or tabbing to) a point lights where the origin
 *  would land on the stock in the 3D view; leaving it, or picking it, clears that light, since the view's
 *  WCS axes then stand on the picked point. */
export function CornerPlate({ form, held }: { form: Form; held: Availability | undefined }) {
  const w = useText('ui2-setup.m3b8')
  const { words, stockBounds, selCorner, cornerFace } = form
  // the light never outlives the plate (mode changed, card closed)
  useEffect(() => () => { getVp()?.setZeroPointPreview?.(null) }, [])
  if (!stockBounds) return null
  const light = (def: typeof CORNER_DEFS[number] | null) =>
    getVp()?.setZeroPointPreview?.(def ? cornerToWorld(def, stockBounds, cornerFace) : null)
  const dx = Math.max(stockBounds.max.x - stockBounds.min.x, 1e-6)
  const dy = Math.max(stockBounds.max.y - stockBounds.min.y, 1e-6)
  // a very long or very narrow stock still leaves the nine points apart
  const ratio = Math.min(1, Math.max(0.35, dy / dx))
  const blocked = held !== undefined && !held.ready
  const picked = CORNER_DEFS.find(d => d.row === selCorner.row && d.col === selCorner.col)
  return (
    <div className="ui2-origin-picker" data-testid="setup-corner-plate">
      <span className="ui2-origin-edge">{words('SetupModal.back_y')}</span>
      <div className="ui2-origin-plate" role="radiogroup" aria-label={words('SetupModal.stock_corner')}>
        {/* sizes the plate to the stock's own proportions */}
        <svg className="ui2-origin-sizer" viewBox={`0 0 100 ${Math.round(100 * ratio)}`} aria-hidden="true" />
        <span className="ui2-origin-stock" aria-hidden="true" />
        {picked && <span className="ui2-origin-axes-at" aria-hidden="true" data-row={picked.row} data-col={picked.col} />}
        {CORNER_DEFS.map(def => {
          const on = def === picked
          return (
            <Tooltip key={`${def.row}-${def.col}`} text={def.label}>
              <button
                type="button" role="radio" className="ui2-origin-dot" data-testid={`setup-corner-${def.row}-${def.col}`}
                aria-label={def.label} aria-checked={on} aria-disabled={blocked || undefined}
                data-row={def.row} data-col={def.col}
                onMouseEnter={() => light(def)} onFocus={() => light(def)}
                onMouseLeave={() => light(null)} onBlur={() => light(null)}
                onClick={() => { if (!blocked) { light(null); form.handleCornerClick(def) } }}
              >
                <span className="ui2-origin-dot-mark" />
              </button>
            </Tooltip>
          )
        })}
      </div>
      <span className="ui2-origin-edge">{words('SetupModal.front_y')}</span>
      <span className="ui2-origin-axes" aria-label={w('axesNote')}>
        <svg viewBox="0 0 40 40" width="28" height="28" aria-hidden="true">
          <path d="M6 34H34M29 30L34 34L29 38" className="ui2-origin-ax" data-axis="x" />
          <path d="M6 34V6M2 11L6 6L10 11" className="ui2-origin-ax" data-axis="y" />
        </svg>
        <span data-axis="x">{words('SetupModal.x')}</span>
        <span data-axis="y">{words('SetupModal.y')}</span>
      </span>
    </div>
  )
}

/** ORIGIN (MM) over X -118.213  Y -36.390  Z 5.000, one column each so the figures line up at any scale. */
export function OriginReadout({ form }: { form: Form }) {
  const { words, origin } = form
  const fmt = (v: number) => units.formatLength(v, { withUnit: false })
  return (
    <div className="ui2-origin-readout" data-testid="setup-origin-readout">
      <span className="ui2-origin-readout-label">{words('SetupModal.origin')}<span className="ui2-origin-readout-unit">{units.unitLabel('length')}</span></span>
      <span className="ui2-origin-readout-vals">
        {(['x', 'y', 'z'] as const).map(a => (
          <span key={a} className="ui2-origin-readout-val" data-axis={a} data-testid={`setup-origin-readout-${a}`}>
            <span className="ui2-origin-readout-axis">{a.toUpperCase()}</span>{fmt(origin[a])}
          </span>
        ))}
      </span>
    </div>
  )
}
