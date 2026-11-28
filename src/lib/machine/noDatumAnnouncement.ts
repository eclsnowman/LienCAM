import { useMachineControl } from '../../store/machineControlStore'

// Layout changes can remount Position while a connection stays live.
// Console advice belongs to the connection, rather than the panel instance.
let announced: string | null = null
useMachineControl.subscribe((next, previous) => {
  if (next.connectionPhase !== previous.connectionPhase || next.homed !== previous.homed) announced = null
})

export function announceNoDatumOnce(machineId: string, text: string | null): void {
  const key = text === null ? null : `${machineId}:${text}`
  if (key === announced) return
  announced = key
  if (text) useMachineControl.getState().pushConsole('tx', text, 'info')
}
