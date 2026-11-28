import { defineNumberEntry } from './numberEntry'
import { splitNumberEntry } from '../../../units/numberEntry'
import { useText } from '../../../../i18n'
import { useEffect, useRef, useState } from 'react'
import { useSketcherTool } from '../useSketcherTool'
import { sketcherTools } from '../toolController'
import { sketcherToolStore } from '../toolStore'
import { useSelectAllOnClick } from '../../../../components/ui/selectAllOnClick'
import { Toggle } from '../../../../components/kit/inputs'
import {
  confirmOverlayModel, type ConfirmOverlayField,
} from '../../confirmOverlay'
import {
  chamferSetMode, chamferSetD2, chamferSetAngleDeg, chamferToggleSwap,
  type ChamferChainState, type ChamferMode,
} from '../../tools/chamferTool'
import type { PathPatternChainState } from '../../tools/patternTools'
import { transformPlaced } from '../../tools/transformTools'
import {
  transformBoxAnchor, transformBoxFields, transformBoxValue,
  type TransformBoxField, type TransformBoxFieldId,
} from './transformBox'
import { toDisplay, unitLabel } from '../../../ui/unitFormat'
import { formatNumUnit } from '../../../../components/ui/NumericInput'
import { isEquationInput, previewDimInput, resolveCountToInteger, resolveDimInput } from '../../dimExpr'
import type { SketcherOverlaysPort } from './port'
import { posedSurface } from './port'
import { patternBoxAnchor, patternBoxFields, patternBoxValue, type PatternBoxField, type PatternBoxFieldId } from './patternBox'
import { Check, X } from 'lucide-react'

// WO-1570: mode/d2/angle/swap live on each staged ChamferCornerPick (see
// chamferTool.ts), not a new toolStore scalar -- out of this WO's owned
// paths. Writing straight to the singleton store's `chain` field mirrors
// the precedent in SketchDrawValueInput.tsx (same package, same store),
// and `chain` is already a generic field every tool's chain flows through.
function editChamferChain(edit: (chain: ChamferChainState) => ChamferChainState): void {
  sketcherToolStore.setState((s) => {
    if (!s.chain || s.chain.kind !== 'chamfer') return {}
    return { chain: edit(s.chain) }
  })
}

// WO-1569 (decide-and-log #3, patternTools.ts): Count/Spacing mode/Orientation
// live on the pathpat chain itself, not a toolStore scalar. Same precedent as
// editChamferChain above.
function editPathPatternChain(edit: (chain: PathPatternChainState) => PathPatternChainState): void {
  sketcherToolStore.setState((s) => {
    if (!s.chain || s.chain.kind !== 'pathpat') return {}
    return { chain: edit(s.chain) }
  })
}

/**
 * Floating confirm overlay for staged MODIFY flows (interaction
 * framework rework): fillet corner batches, offset distance, pattern
 * count/angle. Docked just above the prompt bar (consistent position).
 * Pure render of the headless confirmOverlayModel — value edits dispatch
 * the per-field package setters (live preview re-renders through the tool
 * overlay channel), Apply commits via sketcherTools.overlayApply, Cancel = Esc
 * (back one step, not full disarm).
 *
 * WO SKC-14C: the scalars it edits were already package state; the session flag
 * and the document now arrive through the host port.
 */
export function SketchConfirmOverlay({ port }: { port: SketcherOverlaysPort }) {
  const workbenchText = useText('sketch-and-model-workbench')
  const isSketch = port.useIsSketchActive()
  const tool = useSketcherTool((s) => s.tool)
  const chain = useSketcherTool((s) => s.chain)
  const activeSketch = port.useSketch()
  const filletRadius = useSketcherTool((s) => s.filletRadius)
  const chamferSetback = useSketcherTool((s) => s.chamferSetback)
  const offsetDistance = useSketcherTool((s) => s.offsetDistance)
  const linearCount = useSketcherTool((s) => s.linearPatternCount)
  const circularCount = useSketcherTool((s) => s.circularPatternCount)
  const circularAngleDeg = useSketcherTool((s) => s.circularPatternAngleDeg)
  const escape = sketcherTools.escape
  const setFilletRadius = sketcherTools.setFilletRadius
  const setChamferSetback = sketcherTools.setChamferSetback
  const setOffsetDistance = sketcherTools.setOffsetDistance
  const setLinearCount = sketcherTools.setLinearPatternCount
  const setCircularCount = sketcherTools.setCircularPatternCount
  const setCircularAngle = sketcherTools.setCircularPatternAngle
  const setTransformValue = sketcherTools.setTransformValue
  const setKeepOriginal = sketcherTools.setTransformKeepOriginal
  const displayUnits = port.useDisplayUnits()

  // A field carries a LENGTH (radius/distance, model mm) when its model unit
  // is 'mm'. Those convert mm<->display at this overlay edge (ADR-0022); the
  // store/solver keep radius+distance in mm. Counts (unit===null) and the
  // pattern step ANGLE (unit==='deg') are not lengths and pass through.
  const isLengthField = (f: ConfirmOverlayField) => f.unit === 'mm'

  // B12: per-field editable draft so the field tolerates an empty/partial
  // intermediate state (select-all-overwrite) without snapping back. A valid
  // parse still drives the live preview immediately (keystroke -> store).
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  // In-view inputs are refreshed by the frame loop after blur. Retain their
  // command text separately until the shared Apply boundary has delivered it.
  const inViewDrafts = useRef<Record<string, { raw: string; value: number | null; input: HTMLInputElement }>>({})
  useEffect(() => { inViewDrafts.current = {} }, [tool, isSketch, activeSketch?.id])
  // SKC-DRAW-EXPR: live fail-loud feedback for "=..." equations on length/angle
  // draw-time fields (same resolver the placed-dimension editor uses). Null for
  // plain-number text so the pre-existing path stays byte-identical.
  const [previews, setPreviews] = useState<Record<string, { text: string; isError: boolean }>>({})
  // Shared click-selects-all contract (selectAllOnClick.ts); one instance
  // serves every field (focus arms, the paired mouseUp consumes).
  const selectAll = useSelectAllOnClick()

  if (!isSketch || !activeSketch) { inViewDrafts.current = {}; return null }

  const model = confirmOverlayModel(
    { tool, chain },
    {
      entities: activeSketch.entities,
      constraints: activeSketch.constraints,
      dimensions: activeSketch.dimensions,
      filletRadius,
      chamferSetback,
      offsetDistance,
      linearPatternCount: linearCount,
      circularPatternCount: circularCount,
      circularPatternAngleDeg: circularAngleDeg,
    },
  )
  if (!model) { inViewDrafts.current = {}; return null }

  // WO-1437 (BUG-496): the OK button must refuse exactly like Enter when a
  // visible field carries an unresolved expression error. An erroring draft is
  // never dispatched into the store, so applying would silently commit the last
  // successfully-resolved value. Guard BOTH entry points against any visible
  // field error and disable the button so the refusal is visible up front.
  const hasFieldError = model.fields.some((f) => previews[f.id]?.isError)

  const apply = () => {
    if (hasFieldError) return false
    for (const field of model.fields) {
      const inView = inViewDrafts.current[field.id]
      if (inView?.value === null) { inView.input.focus(); return false }
      const raw = inView?.raw ?? drafts[field.id] ?? ''
      const refusal = defineNumberEntry(port, raw, inView?.value ?? field.value)
      if (refusal !== null) {
        setPreviews(p => ({ ...p, [field.id]: { text: refusal, isError: true } }))
        if (inView) {
          inView.input.setCustomValidity(refusal)
          inView.input.focus()
          inView.input.reportValidity()
        }
        return false
      }
    }
    inViewDrafts.current = {}
    sketcherTools.overlayApply()
    return true
  }
  const cancel = () => { inViewDrafts.current = {}; escape() }
  const onInViewChange: InViewChange = (id, raw, value, input) => {
    inViewDrafts.current[id] = { raw, value, input }
    // The latest edit wins when both presentations edit the same scalar.
    setDrafts(d => { const n = { ...d }; delete n[id]; return n })
    setPreviews(p => { const n = { ...p }; delete n[id]; return n })
  }

  const onFieldChange = (field: ConfirmOverlayField, raw: string) => {
    delete inViewDrafts.current[field.id]
    // Keep the raw draft so empty/partial states ("", "-", "1.") survive.
    setDrafts((d) => ({ ...d, [field.id]: raw }))
    raw = splitNumberEntry(raw).text
    // SKC-DRAW-EXPR: length/angle draw-time fields reuse the placed-dimension
    // equation resolver (dimExpr.ts); integer counts keep the pre-existing path.
    // SKC-COUNT-EXPR: pattern count fields ALSO accept "=..." arithmetic through
    // the same DOC-4 engine, then truncate/validate to a positive integer >= min.
    if (field.integer) {
      if (isEquationInput(raw)) {
        const r = resolveCountToInteger(raw, field.min)
        if (!r.ok) {
          setPreviews((p) => ({ ...p, [field.id]: { text: r.message, isError: true } }))
          return
        }
        setPreviews((p) => ({ ...p, [field.id]: { text: `= ${r.count}`, isError: false } }))
        switch (field.id) {
          case 'pattern-count':
            if (model.tool === 'pattern-path') editPathPatternChain((c) => ({ ...c, count: r.count }))
            else if (model.tool === 'pattern-linear') setLinearCount(r.count)
            else setCircularCount(r.count)
            break
        }
        return
      }
      const v = parseInt(raw, 10)
      if (!Number.isFinite(v)) {
        setPreviews((p) => { const n = { ...p }; delete n[field.id]; return n })
        return
      }
      setPreviews((p) => { const n = { ...p }; delete n[field.id]; return n })
      switch (field.id) {
        case 'pattern-count':
          if (model.tool === 'pattern-path') editPathPatternChain((c) => ({ ...c, count: v }))
          else if (model.tool === 'pattern-linear') setLinearCount(v)
          else setCircularCount(v)
          break
      }
      return
    }
    const isAngle = field.unit === 'deg'
    // A unitless field (the scale factor) is a plain number: resolve it in mm so
    // inch display never converts it as a length.
    const units = field.unit === null ? 'mm' : displayUnits
    const r = resolveDimInput(raw, isAngle, units)
    const preview = previewDimInput(raw, isAngle, units)
    if (preview) setPreviews((p) => ({ ...p, [field.id]: preview }))
    else setPreviews((p) => { const n = { ...p }; delete n[field.id]; return n })
    if (!r.ok) return  // don't push an invalid/NaN value into the tool store
    // The tool store keeps lengths in mm and the circular-pattern step in
    // degrees; resolveDimInput returns radians for angles, so convert back.
    const v = isAngle ? (r.mm * 180) / Math.PI : r.mm
    switch (field.id) {
      case 'fillet-radius': setFilletRadius(v); break
      case 'chamfer-setback': setChamferSetback(v); break
      case 'chamfer-d2': editChamferChain((c) => chamferSetD2(c, v)); break
      case 'chamfer-angle': editChamferChain((c) => chamferSetAngleDeg(c, v)); break
      case 'offset-distance': setOffsetDistance(v); break
      case 'pattern-angle': setCircularAngle(v); break
      case 'pattern-path-spacing': editPathPatternChain((c) => ({ ...c, fixedSpacing: v })); break
      case 'move-dx': setTransformValue('dx', v); break
      case 'move-dy': setTransformValue('dy', v); break
      case 'rotate-angle': setTransformValue('angleDeg', v); break
      case 'scale-factor': setTransformValue('factor', v); break
    }
  }

  return (<>
    <div className="sketch-confirm-overlay" role="dialog" aria-label={workbenchText('SketchConfirmOverlay.confirm', { title: String(model.title) })}>
      <span className="sketch-confirm-title">{model.title}</span>
      {model.modeOptions && (
        <span className="sketch-confirm-field sketch-confirm-chamfer-modes">
          {model.modeOptions.map((m) => (
            <button
              key={m.id}
              type="button"
              className="sketch-prompt-btn"
              style={m.selected ? { fontWeight: 700, textDecoration: 'underline' } : undefined}
              aria-pressed={m.selected}
              onClick={() => {
                if (m.id === 'path-spacing-equal') editPathPatternChain((c) => ({ ...c, spacingMode: 'equal' }))
                else if (m.id === 'path-spacing-fixed') editPathPatternChain((c) => ({ ...c, spacingMode: 'fixed' }))
                else editChamferChain((c) => chamferSetMode(c, m.id as ChamferMode))
              }}
              data-tooltip={m.label}
            >
              <span>{m.label}</span>
            </button>
          ))}
          {model.swapAvailable && (
            <button
              type="button"
              className="sketch-prompt-btn"
              onClick={() => editChamferChain((c) => chamferToggleSwap(c))}
              data-tooltip={workbenchText('SketchConfirmOverlay.swapWhichLegGetsD1TheDistance')}
            >
              <span>{workbenchText('SketchConfirmOverlay.swap')}</span>
            </button>
          )}
        </span>
      )}
      {model.fields.map((f) => {
        const len = isLengthField(f)
        // Display value (no suffix): length fields convert mm -> display.
        //
        // HELP-QA-9 (second half). This used fmtDim, which is toFixed(3) for
        // mm, while every NumericInput in the app renders the SAME stored
        // number through formatNumUnit -> formatNum, which is
        // String(parseFloat(v.toFixed(10))). One fillet radius therefore
        // appeared twice, differently, on one screen: the strip said "17.500"
        // while the toolbox's Fillet radius row said "17.499", and the
        // in-canvas popup said "17.5". Three readouts of one value is the
        // "confusing / uninformative" criterion by itself, and it also reads
        // as a precision bug the app does not actually have.
        //
        // Use the shared editable-number formatter so a value renders
        // identically wherever it is shown. fmtDim stays right for read-only
        // dimension TEXT (fixed decimals line up in a column); this is an
        // editable field, and editable fields are formatNumUnit's job.
        // Non-length fields (the circular-pattern angle, counts) still go
        // through formatNumUnit with no `units` arg: that's the noise-strip
        // ONLY path (formatNum), since an angle/count is not a length and
        // must not take the mm<->inch conversion branch.
        const dispValue = len ? formatNumUnit(f.value, displayUnits) : formatNumUnit(f.value)
        const dispMin = len ? toDisplay(f.min, displayUnits) : f.min
        const dispUnit = len ? unitLabel(displayUnits) : f.unit
        // Preserve the number-input arrow-key stepping (1 for counts, 0.1
        // otherwise, clamped at min like the native spinner) — same live
        // keystroke -> store path as typing. Equation drafts are not nudged.
        const stepField = (dir: 1 | -1) => {
          const raw = String(drafts[f.id] ?? dispValue)
          if (isEquationInput(raw)) return
          const cur = parseFloat(raw)
          let next = (Number.isFinite(cur) ? cur : 0) + dir * (f.integer ? 1 : 0.1)
          next = parseFloat(next.toFixed(6))  // kill float noise
          if (next < dispMin) next = dispMin
          onFieldChange(f, String(next))
        }
        return (
          <label key={f.id} className="sketch-confirm-field">
            <span>{f.label}</span>
            <input
              // type="text" + inputMode (not type="number") so the shared
              // click-selects-all contract works (selection APIs are a spec
              // no-op on number inputs). min lives in stepField above.
              // SKC-DRAW-EXPR/SKC-COUNT-EXPR: all confirm fields accept "=..."
              // equations, so keep inputMode "text" (letters/symbols are
              // reachable). Count fields still show no unit suffix.
              type="text"
              inputMode="text"
              value={drafts[f.id] ?? dispValue}
              style={len && displayUnits === 'inch' ? { width: '5.5em' } : undefined}
              onChange={(e) => onFieldChange(f, e.target.value)}
              onFocus={selectAll.onFocus}
              onMouseUp={selectAll.onMouseUp}
              onBlur={(e) => {
                // ADR-0003: a bad equation never quietly reverts to the old
                // value on click-away -- keep the error visible and focused.
                if (previews[f.id]?.isError) { e.target.focus(); return }
                const refusal = defineNumberEntry(port, e.target.value, f.value)
                if (refusal !== null) {
                  setPreviews(p => ({ ...p, [f.id]: { text: refusal, isError: true } }))
                  e.target.focus(); return
                }
                setDrafts((d) => { const n = { ...d }; delete n[f.id]; return n })
              }}
              onKeyDown={(e) => {
                // Enter applies, Esc cancels — handled here so the
                // viewport's window-level handler never double-fires.
                if (e.key === 'Enter') {
                  if (previews[f.id]?.isError) { e.preventDefault(); e.stopPropagation(); return }
                  e.preventDefault(); e.stopPropagation(); apply()
                }
                if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel() }
                if (e.key === 'ArrowUp')   { e.preventDefault(); stepField(1) }
                if (e.key === 'ArrowDown') { e.preventDefault(); stepField(-1) }
              }}
            />
            {dispUnit && <span className="sketch-confirm-unit">{dispUnit}</span>}
            {previews[f.id] && (
              <span
                className={`sketch-dim-eq-preview${previews[f.id].isError ? ' sketch-dim-eq-preview-error' : ''}`}
                onPointerDown={(e) => e.stopPropagation()}
              >
                {previews[f.id].text}
              </span>
            )}
          </label>
        )
      })}
      {model.toggles?.map((t) => (
        <span key={t.id} className="sketch-confirm-field">
          <Toggle ariaLabel={t.label} label={t.label} on={t.checked}
            onChange={(on) => {
              if (t.id === 'follow-tangent') editPathPatternChain((c) => ({ ...c, followTangent: on }))
              else setKeepOriginal(on)
            }} />
        </span>
      ))}
      {model.info && <span className="sketch-confirm-info">{model.info}</span>}
      <span className="sketch-confirm-hint">{model.hint}</span>
      <span className="sketch-confirm-actions">
        <button
          className="sketch-prompt-btn sketch-prompt-btn-confirm"
          onClick={() => { if (hasFieldError) return; apply() }}
          disabled={hasFieldError}
          data-tooltip={workbenchText('SketchConfirmOverlay.enter', { applyLabel: String(model.applyLabel) })}
        >
          <Check size={12} aria-hidden />
          <span>{model.applyLabel}</span>
        </button>
        <button
          className="sketch-prompt-btn"
          onClick={cancel}
          data-tooltip={workbenchText('SketchConfirmOverlay.cancelEscBackOneStep')}
        >
          <X size={12} aria-hidden />
          <span>{workbenchText('SketchConfirmOverlay.cancel')}</span>
        </button>
      </span>
    </div>
    {/* In-view handles B7: the same transform values beside the geometry (the bar above stays) */}
    <TransformValueBox port={port} onChange={onInViewChange} apply={apply} cancel={cancel} />
    <PatternValueBox port={port} onChange={onInViewChange} apply={apply} cancel={cancel} />
  </>)
}

// In-view handles B7: the placed Move / Rotate / Scale values beside the geometry. Once the
// placement clicks are done, a small box sits next to the thing being changed (Move: the
// destination of the base point; Rotate: the centre; Scale: the base point) with the same values
// as the bottom confirm overlay: dX / dY, the angle or the factor. Typing writes the SAME chain
// values through the same setter, so the ghost follows and both places always agree; Enter
// applies (one undo step, the overlay's own Apply), Esc goes back one step. The bottom overlay
// stays as it is (Architect 11-03; removing it is the owner's call).
//
// The box is moved every frame from the chain without a React render, and only its fields take
// clicks, so it never eats a pick on the canvas.

// Short and legible beside the geometry (3 decimals, like the type-a-value box); the chain keeps
// the full value, so an Enter with nothing typed applies exactly what the placement clicks set.
function boxText(kind: TransformBoxField['kind'], v: number, units: 'mm' | 'inch'): string {
  const shown = kind === 'length' ? toDisplay(v, units) : v
  return String(+shown.toFixed(3))
}

const LABEL = {
  dx: 'SketchTransformValueBox.dx', dy: 'SketchTransformValueBox.dy',
  angle: 'SketchTransformValueBox.angle', factor: 'SketchTransformValueBox.factor',
} as const

type InViewChange = (id: string, raw: string, value: number | null, input: HTMLInputElement) => void
interface InViewProps {
  port: SketcherOverlaysPort
  onChange: InViewChange
  apply: () => boolean
  cancel: () => void
}

function TransformValueBox({ port, onChange, apply, cancel }: InViewProps) {
  const text = useText('sketch-and-model-workbench')
  const isSketch = port.useIsSketchActive()
  const units = port.useDisplayUnits()
  const chain = useSketcherTool((s) => s.chain)
  const placed = isSketch && chain?.kind === 'transform' && transformPlaced(chain)
  const op = chain?.kind === 'transform' ? chain.op : null
  const root = useRef<HTMLDivElement>(null)
  const inputs = useRef<Partial<Record<TransformBoxFieldId, HTMLInputElement | null>>>({})
  // fields being typed in: the frame loop leaves them alone until Enter, Esc or leaving the box
  const editing = useRef<Set<TransformBoxFieldId>>(new Set())

  useEffect(() => {
    if (!placed || op === null) return
    const fields = transformBoxFields(op)
    let raf = 0
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const el = root.current
      const surface = posedSurface(port)
      const ch = sketcherToolStore.getState().chain
      if (!el || !surface || ch?.kind !== 'transform') return
      const at = transformBoxAnchor(ch)
      if (!at) return
      const screen = surface.worldToScreen(at.x, at.y, 0)
      let px = screen.x + 16
      let py = screen.y + 16
      const host = el.parentElement
      if (host && host.clientWidth > 0 && host.clientHeight > 0) {
        const maxX = host.clientWidth - el.offsetWidth - 4
        const maxY = host.clientHeight - el.offsetHeight - 4
        if (maxX > 4) px = Math.min(Math.max(px, 4), maxX)
        if (maxY > 4) py = Math.min(Math.max(py, 4), maxY)
      }
      el.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px)`
      for (const f of fields) {
        const input = inputs.current[f.id]
        if (input && !editing.current.has(f.id)) input.value = boxText(f.kind, ch[f.id], units)
      }
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [placed, op, port, units])

  if (!placed || op === null) return null
  const fields = transformBoxFields(op)
  const unitOf = (f: TransformBoxField) => (f.kind === 'length' ? unitLabel(units) : f.kind === 'angle' ? '°' : null)
  const release = () => { editing.current.clear() }

  return (
    <div
      ref={root}
      className="sketch-dim-editor sketch-draw-value sketch-transform-box"
      data-testid="sketch-transform-box"
      style={{ transform: 'translate(-1000px, -1000px)', pointerEvents: 'none', display: 'flex', gap: 6 }}
    >
      {fields.map((f) => (
        <label key={f.id} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <span>{text(LABEL[f.labelKey])}</span>
          <input
            ref={(el) => { inputs.current[f.id] = el }}
            className="sketch-dim-input"
            type="text"
            inputMode="decimal"
            data-testid={`sketch-transform-box-${f.id}`}
            aria-label={text('SketchTransformValueBox.field', { label: text(LABEL[f.labelKey]) })}
            style={{ pointerEvents: 'auto' }}
            onPointerDown={(e) => e.stopPropagation()}
            onFocus={(e) => { editing.current.add(f.id); e.currentTarget.select() }}
            onChange={(e) => {
              editing.current.add(f.id)
              e.currentTarget.setCustomValidity('')
              const v = transformBoxValue(f.kind, e.currentTarget.value, units)
              const id = f.id === 'dx' ? 'move-dx' : f.id === 'dy' ? 'move-dy' : f.id === 'angleDeg' ? 'rotate-angle' : 'scale-factor'
              onChange(id, e.currentTarget.value, v, e.currentTarget)
              if (v !== null) sketcherTools.setTransformValue(f.id, v)
            }}
            onBlur={(e) => {
              if (e.relatedTarget instanceof Node && root.current?.contains(e.relatedTarget)) return
              release()
            }}
            onKeyDown={(e) => {
              // the box answers its own keys, so the view's window handler never fires twice
              e.stopPropagation()
              if (e.key === 'Enter') {
                e.preventDefault()
                const value = transformBoxValue(f.kind, e.currentTarget.value, units)
                if (value === null) return
                if (apply()) { release(); e.currentTarget.blur() }
              } else if (e.key === 'Escape') {
                e.preventDefault(); release(); e.currentTarget.blur(); cancel()
              }
            }}
          />
          {unitOf(f) && <span className="sketch-dim-unit">{unitOf(f)}</span>}
        </label>
      ))}
    </div>
  )
}

// In-view handles B10: a placed sketch pattern's values beside its ghost copies, as B7 does for
// Move / Rotate / Scale. A linear pattern's box sits at its last copy (it follows the row as the
// count changes), a circular pattern's at its centre. Typing writes the SAME store values through
// the same setters as the bottom overlay (which stays), Enter applies through the overlay's own
// Apply (one undo step), Esc goes back one step. Moved every frame without a React render; only its
// fields take clicks.
const PATTERN_LABEL = { count: 'SketchPatternValueBox.count', step: 'SketchPatternValueBox.step', spacing: 'SketchPatternValueBox.spacing' } as const

function PatternValueBox({ port, onChange, apply, cancel }: InViewProps) {
  const text = useText('sketch-and-model-workbench')
  const isSketch = port.useIsSketchActive()
  const chain = useSketcherTool((s) => s.chain)
  const units = port.useDisplayUnits()
  // G8: a path pattern's box too (its count, and its spacing when fixed)
  const patternChain = chain?.kind === 'linpat' || chain?.kind === 'circpat' || chain?.kind === 'pathpat' ? chain : null
  const fields = isSketch ? patternBoxFields(patternChain) : null
  const shape = fields === null ? null : fields.map((f) => f.id).join(',')
  const root = useRef<HTMLDivElement>(null)
  const inputs = useRef<Partial<Record<PatternBoxFieldId, HTMLInputElement | null>>>({})
  const editing = useRef<Set<PatternBoxFieldId>>(new Set())

  useEffect(() => {
    if (shape === null) return
    let raf = 0
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const el = root.current
      const surface = posedSurface(port)
      const st = sketcherToolStore.getState()
      const ch = st.chain
      if (!el || !surface || (ch?.kind !== 'linpat' && ch?.kind !== 'circpat' && ch?.kind !== 'pathpat')) return
      const at = patternBoxAnchor(ch, st.linearPatternCount)
      if (!at) return
      const screen = surface.worldToScreen(at.x, at.y, 0)
      let px = screen.x + 16
      let py = screen.y + 16
      const host = el.parentElement
      if (host && host.clientWidth > 0 && host.clientHeight > 0) {
        const maxX = host.clientWidth - el.offsetWidth - 4
        const maxY = host.clientHeight - el.offsetHeight - 4
        if (maxX > 4) px = Math.min(Math.max(px, 4), maxX)
        if (maxY > 4) py = Math.min(Math.max(py, 4), maxY)
      }
      el.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px)`
      const values: Record<PatternBoxFieldId, number> = {
        count: ch.kind === 'linpat' ? st.linearPatternCount : ch.kind === 'pathpat' ? ch.count : st.circularPatternCount,
        stepDeg: st.circularPatternAngleDeg,
        spacing: ch.kind === 'pathpat' ? toDisplay(ch.fixedSpacing, units) : 0,
      }
      for (const id of shape.split(',') as PatternBoxFieldId[]) {
        const input = inputs.current[id]
        if (input && !editing.current.has(id)) input.value = String(+values[id].toFixed(3))
      }
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [shape, port, units])

  if (fields === null || patternChain === null) return null
  const release = () => { editing.current.clear() }
  const write = (f: PatternBoxField, v: number) => {
    if (f.id === 'stepDeg') sketcherTools.setCircularPatternAngle(v)
    else if (f.id === 'spacing') editPathPatternChain((c) => ({ ...c, fixedSpacing: v }))
    else if (patternChain.kind === 'pathpat') editPathPatternChain((c) => ({ ...c, count: v }))
    else if (patternChain.kind === 'linpat') sketcherTools.setLinearPatternCount(v)
    else sketcherTools.setCircularPatternCount(v)
  }

  return (
    <div
      ref={root}
      className="sketch-dim-editor sketch-draw-value sketch-pattern-box"
      data-testid="sketch-pattern-box"
      style={{ transform: 'translate(-1000px, -1000px)', pointerEvents: 'none', display: 'flex', gap: 6 }}
    >
      {fields.map((f) => (
        <label key={f.id} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <span>{text(PATTERN_LABEL[f.labelKey])}</span>
          <input
            ref={(el) => { inputs.current[f.id] = el }}
            className="sketch-dim-input"
            type="text"
            inputMode={f.kind === 'count' ? 'numeric' : 'decimal'}
            data-testid={`sketch-pattern-box-${f.id}`}
            aria-label={text('SketchTransformValueBox.field', { label: text(PATTERN_LABEL[f.labelKey]) })}
            style={{ pointerEvents: 'auto' }}
            onPointerDown={(e) => e.stopPropagation()}
            onFocus={(e) => { editing.current.add(f.id); e.currentTarget.select() }}
            onChange={(e) => {
              editing.current.add(f.id)
              e.currentTarget.setCustomValidity('')
              const v = patternBoxValue(f.kind, e.currentTarget.value, units)
              const id = f.id === 'count' ? 'pattern-count' : f.id === 'stepDeg' ? 'pattern-angle' : 'pattern-path-spacing'
              onChange(id, e.currentTarget.value, v, e.currentTarget)
              if (v !== null) write(f, v)
            }}
            onBlur={(e) => {
              if (e.relatedTarget instanceof Node && root.current?.contains(e.relatedTarget)) return
              release()
            }}
            onKeyDown={(e) => {
              // the box answers its own keys, so the view's window handler never fires twice
              e.stopPropagation()
              if (e.key === 'Enter') {
                e.preventDefault()
                const value = patternBoxValue(f.kind, e.currentTarget.value, units)
                if (value === null) return
                if (apply()) { release(); e.currentTarget.blur() }
              } else if (e.key === 'Escape') {
                e.preventDefault(); release(); e.currentTarget.blur(); cancel()
              }
            }}
          />
          {f.kind === 'angle' && <span className="sketch-dim-unit">°</span>}
          {f.kind === 'length' && <span className="sketch-dim-unit">{unitLabel(units)}</span>}
        </label>
      ))}
    </div>
  )
}
