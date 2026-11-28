// In-view handles B6: Move's typed position beside the gizmo. While Setup's Move is on and a part's
// gizmo shows, a small X / Y / Z box sits next to the gizmo with the part's position. Typing a value
// and pressing Enter puts the part there through the viewport's moveSelectedPartTo, which commits it
// exactly as a gizmo drag's release does (same routing, one undo step). Tab steps X, Y, Z; Esc puts
// the values back. The box follows the gizmo every frame without a React render, and it never takes
// clicks off the view outside its own fields.
import { useEffect, useRef, useState } from 'react'
import { Tooltip } from '../../components/kit'
import { useText } from '../../i18n'
import { useCamStore } from '../../store'
import { units } from '../../lib/units'
import { commitEntryParameter, parseNumberEntry } from '../../lib/units/numberEntry'
import { AXES, moveAnchor, moveViewport, typedPosition, type Axis } from './moveBox'
import { useActiveWorkspaceId } from '../shell/workspaces'
import { usePlacement } from './placement'
import './setup.css'

export function MoveValueBox() {
  const t = useText('ui2-setup.wo3294')
  const workspace = useActiveWorkspaceId()
  const { mode, layOnFace } = usePlacement()
  const selected = useCamStore(s => s.viewer.selectedGeometryId)
  const on = workspace === 'setup' && mode === 'translate' && !layOnFace && selected !== null
  const root = useRef<HTMLDivElement>(null)
  const inputs = useRef<Record<Axis, HTMLInputElement | null>>({ x: null, y: null, z: null })
  // typed but not yet committed: the frame loop leaves these fields alone
  const typed = useRef<Partial<Record<Axis, string>>>({})
  const [shown, setShown] = useState(false)

  useEffect(() => {
    if (!on) return
    let raf = 0
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const el = root.current
      const vp = moveViewport()
      const anchor = moveAnchor()
      const canvas = document.querySelector<HTMLElement>('.viewport-canvas')
      const visible = anchor !== null && vp?.worldToScreen !== undefined && canvas !== null
      setShown(prev => (prev === visible ? prev : visible))
      if (!visible || el === null) return
      const rect = canvas.getBoundingClientRect()
      const at = vp.worldToScreen!(anchor.world.x, anchor.world.y, anchor.world.z)
      // beside the gizmo, below-right of its centre, kept inside the view
      const x = Math.min(Math.max(rect.left + at.x + 56, rect.left + 4), rect.right - el.offsetWidth - 4)
      const y = Math.min(Math.max(rect.top + at.y + 24, rect.top + 4), rect.bottom - el.offsetHeight - 4)
      el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`
      for (const axis of AXES) {
        const input = inputs.current[axis]
        if (input && typed.current[axis] === undefined) input.value = units.formatLength(anchor.position[axis], { trim: true, withUnit: false })
      }
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [on])

  const pendingEntry = useRef(false)
  const commit = async (): Promise<boolean> => {
    if (pendingEntry.current) return false
    const anchor = moveAnchor()
    if (anchor === null) return false
    const selectedId = useCamStore.getState().viewer.selectedGeometryId
    const entries = { ...typed.current }
    const next = typedPosition(anchor.position, entries)
    if (next === null) return false
    pendingEntry.current = true
    try {
      for (const text of Object.values(entries)) {
        if (text === undefined) continue
        const entry = parseNumberEntry('length', text)
        if (entry.parameter === undefined) continue
        const refusal = await commitEntryParameter(entry)
        if (refusal !== null) {
          useCamStore.getState().addConsoleEvent({ severity: 'error', source: 'input', message: refusal })
          return false
        }
      }
      if (useCamStore.getState().viewer.selectedGeometryId !== selectedId) return false
      typed.current = {}
      return moveViewport()?.moveSelectedPartTo?.(next) ?? false
    } catch (error) {
      useCamStore.getState().addConsoleEvent({ severity: 'error', source: 'input', message: String(error) })
      return false
    } finally { pendingEntry.current = false }
  }
  const reset = () => { typed.current = {} }

  if (!on) return null
  return (
    <div ref={root} className="setup-move-box" data-testid="setup-move-box" hidden={!shown}>
      {AXES.map(axis => (
        <label key={axis} className="setup-move-box-field">
          <span className="setup-move-box-label">{axis.toUpperCase()}</span>
          <Tooltip text={t('moveBoxHint')}>
          <input
            ref={el => { inputs.current[axis] = el }}
            type="text"
            inputMode="decimal"
            data-testid={`setup-move-box-${axis}`}
            aria-label={t('moveBoxAxis', { axis: axis.toUpperCase() })}
            onFocus={e => e.currentTarget.select()}
            onChange={e => { typed.current = { ...typed.current, [axis]: e.currentTarget.value } }}
            onKeyDown={e => {
              e.stopPropagation()
              if (e.key === 'Enter') {
                e.preventDefault()
                const input = e.currentTarget
                void commit().then(committed => { if (committed) input.blur() })
              }
              else if (e.key === 'Escape') { e.preventDefault(); reset(); e.currentTarget.blur() }
            }}
            onBlur={e => {
              // leaving the box (not to another of its fields) puts back what was not committed
              if (e.relatedTarget instanceof Node && root.current?.contains(e.relatedTarget)) return
              reset()
            }}
          />
          </Tooltip>
        </label>
      ))}
      <span className="setup-move-box-unit">{units.unitLabel('length')}</span>
    </div>
  )
}
