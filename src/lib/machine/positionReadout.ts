import type { MachineController, MachineStatus } from './controller'

/** A display-only observation. It grants no command authority and consumes
 * neither the controller's status slot nor its lifecycle/reply messages. */
export interface PositionReadout {
  status: MachineStatus
  readSeq?: number
  readAtMs?: number
  receivedAt?: number
  replaced?: number
}
export type PositionReadoutListener = (readout: PositionReadout) => void
export type PositionReadoutSource = (listener: PositionReadoutListener) => () => void

export function subscribePositionReadout(controller: MachineController, listener: PositionReadoutListener): () => void {
  const source = controller as MachineController & { subscribePositionReadout?: PositionReadoutSource }
  return source?.subscribePositionReadout?.(listener) ?? (() => {})
}
