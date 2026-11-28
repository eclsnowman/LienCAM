import { useLayoutEffect, useRef } from 'react'
import { useMachineControl, type MachineControlState } from '../../store/machineControlStore'
import type { MachineController } from '../../lib/machine/controller'
import { getMachineController } from '../../lib/machine/machineSession'
import { subscribePositionReadout } from '../../lib/machine/positionReadout'

/** One persistent text node; status publications never schedule a React render. */
export function LiveMachineText({ read, className, testId, positions = false }: {
  read(state: MachineControlState): string
  className?: string
  testId?: string
  positions?: boolean
}) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const host = ref.current!
    const text = machineTextNode(host)
    const sync = (state: MachineControlState) => {
      const shown = read(state)
      if (text.data !== shown) text.data = shown
    }
    let owner: MachineController | null = null
    let offPosition = () => {}
    const followPosition = () => {
      const next = positions && useMachineControl.getState().connectionPhase === 'connected' ? getMachineController() : null
      if (owner === next) return
      offPosition()
      owner = next
      offPosition = next ? subscribePositionReadout(next, ({ status }) => {
        // Collapsed position readouts use the same newest observation. Other
        // facts (including decoded feed/RPM) keep the native snapshot's meaning.
        sync({ ...useMachineControl.getState(), mpos: status.machinePos, wpos: status.workPos })
      }) : () => {}
    }
    followPosition()
    sync(useMachineControl.getState())
    const offStore = useMachineControl.subscribe(state => { followPosition(); sync(state) })
    return () => { offStore(); offPosition() }
  }, [read, positions])
  return <span ref={ref} className={className} data-testid={testId} />
}

const NUL = String.fromCharCode(0)
export function fillMachineText(template: string, values: Record<string, string | number>): string {
  return template.replace(new RegExp(`${NUL}([^${NUL}]+)${NUL}`, 'g'),(_match, key: string) => String(values[key] ?? ''))
}

/** Reuse the text node when locale or lifecycle props refresh the reader. */
export function machineTextNode(host: HTMLElement): Text {
  const previous = host.firstChild
  if (previous?.nodeType === 3 && host.childNodes.length === 1) return previous as Text
  const text = host.ownerDocument.createTextNode('')
  host.replaceChildren(text)
  return text
}
