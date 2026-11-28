import { useLayoutEffect, useRef } from 'react'
import { useMachineControl } from '../../store/machineControlStore'
import { useSelectAllOnClick } from '../ui/selectAllOnClick'
import { subscribeMachineReadout } from '../../lib/machine/machinePresentation'
import type { MachineController, MachineStatus } from '../../lib/machine/controller'
import { getMachineController } from '../../lib/machine/machineSession'
import { subscribePositionReadout } from '../../lib/machine/positionReadout'

function requestFit(input: HTMLInputElement): void {
  // Use the input's DOM realm (also correct when embedded in another window).
  const event = input.ownerDocument.createEvent('Event')
  event.initEvent('control-readout-change', true, false)
  input.dispatchEvent(event)
}

/** Persistent readout: applied status writes the DOM synchronously, outside React.
 * Focus owns a draft until blur; arriving frames never overwrite an operator's edit. */
export function LiveDroCell({ read, onCommit, className, testId, tooltip, ariaLabel }: {
  read(status?: MachineStatus): { shown: string; editable: boolean }
  onCommit(text: string): boolean | void
  className: string
  testId: string
  tooltip?: string
  /** P11-8: the name a screen reader reads (the cell has no visible label of its own). */
  ariaLabel?: string
}) {
  const ref = useRef<HTMLInputElement>(null)
  const editing = useRef<string | null>(null)
  const selectAll = useSelectAllOnClick()
  useLayoutEffect(() => {
    const input = ref.current!
    const sync = (status?: MachineStatus) => {
      const next = read(status)
      if (input.disabled === next.editable) input.disabled = !next.editable
      if (editing.current !== null) return
      const lengthChanged = input.value.length !== next.shown.length
      if (input.value !== next.shown) input.value = next.shown
      // Fitting is deferred and only requested when the shape changes.
      if (lengthChanged) requestFit(input)
    }
    let owner: MachineController | null = null
    let offPosition = () => {}
    const followPosition = () => {
      const next = useMachineControl.getState().connectionPhase === 'connected' ? getMachineController() : null
      if (owner === next) return
      offPosition()
      owner = next
      offPosition = next ? subscribePositionReadout(next, readout => sync(readout.status)) : () => {}
    }
    followPosition()
    sync()
    const offStore = subscribeMachineReadout(useMachineControl, () => { followPosition(); sync() })
    return () => { offStore(); offPosition() }
  }, [read])
  return <input ref={ref} type="text" inputMode="decimal" readOnly
    className={className} data-testid={testId} data-tooltip={tooltip} placeholder={tooltip} aria-label={ariaLabel}
    onFocus={event => {
      editing.current = event.currentTarget.value
      event.currentTarget.readOnly = false
      selectAll.onFocus(event)
    }}
    onMouseUp={selectAll.onMouseUp}
    onKeyDown={event => {
      if (event.key === 'Escape') {
        editing.current = null
        event.currentTarget.value = read().shown
        event.currentTarget.blur()
      } else if (event.key === 'Enter') event.currentTarget.blur()
    }}
    onBlur={event => {
      const input = event.currentTarget
      const before = editing.current ?? read().shown
      editing.current = null
      input.readOnly = true
      if (input.value !== before) onCommit(input.value)
      const shown = read().shown
      const lengthChanged = input.value.length !== shown.length
      if (input.value !== shown) input.value = shown
      if (lengthChanged) requestFit(input)
    }} />
}
