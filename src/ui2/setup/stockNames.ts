// Owner 11-05 (picture check on the stock flow): a stock's name is unique in the project, whatever
// its case ("Auto Stock 1" and "Auto stock 1" are one name). A new stock takes the first free number.
import { useCamStore } from '../../store'

/** `name` with its number moved on past every name the project's stocks already use, counting
 *  from `from` (a new setup's stock counts from the setup's place, so Setup B's is "Auto Stock 2"
 *  even when no "Auto Stock 1" is left). */
export function freshStockName(name: (n: number) => string, from = 1): (n: number) => string {
  return () => {
    const project = useCamStore.getState().project
    const scene = project.sceneStock
    const used = new Set([
      ...(project.stocks ?? []).map(s => s.name),
      ...(scene.autoStocks ?? []).map(s => s.name),
      ...(scene.fixedStocks ?? []).map(s => s.name),
    ].map(n => n.trim().toLowerCase()))
    for (let n = Math.max(1, from); ; n++) if (!used.has(name(n).trim().toLowerCase())) return name(n)
  }
}

/** Where a new setup's own stock starts counting: the setup's place among the setups. */
export const nextSetupPlace = (): number => useCamStore.getState().project.setups.length + 1
