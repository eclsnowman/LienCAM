import type { LoopData } from './types'
import { operatorLoopRef } from './toolFluteReach'
export { isCircularBoreLoop, boreLoopSelection } from './operationManifest'

export function boreLoopOmission(loop: LoopData, index: number): string {
  return `Bore: ${operatorLoopRef(loop, `Loop ${index + 1}`)} was left out because it is not circular.`
}
