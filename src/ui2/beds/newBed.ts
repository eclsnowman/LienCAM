// W1 (workflow plan, step 1): a bed always has a machine, so New bed asks which one as part of
// making it. Bed 1 is the project's own bed: it runs on the machine picked at first launch (the
// project's machine). Right-click New bed opens the machines as a submenu; the ribbon's New bed
// opens the same list as a menu under its button.
import type { ContextMenuItem } from '../../components/kit'
import { useCamStore } from '../../store'
import { choosableMachines } from '../../lib/machine/machineChoice'
import type { MachineConfig } from '../../types'
import { addBedWithKit } from '../shop-library/kit'
import { objectPick } from '../setup/objectPick'
import { beginCardCreation } from '../../store/cardCreation'

export const W1_BEDS_AREA = 'ui2-setup.w1'

/** The machines a new bed can run on: the project's machine first, then the rest of the library. */
export function bedMachineChoices(): MachineConfig[] {
  const s = useCamStore.getState()
  const own = s.project.machine
  return [own, ...choosableMachines(s.machineLibrary).filter(m => m.id !== own.id)]
}

/** Make a bed on its own copy of `machine` (each bed keeps its own machine, so changing one bed's
 *  machine never changes another's), place that machine's kit on its table and pick the bed.
 *  Returns the bed's id. */
export async function newBedOn(machine: MachineConfig): Promise<string> {
  const done = beginCardCreation()
  try {
    const r = await addBedWithKit({ machine: structuredClone(machine) })
    objectPick.pickBed(r.bedId)
    return r.bedId
  } finally { done() }
}

// ---------------------------------------------------------------- the ribbon's machine menu

let at: { x: number; y: number } | null = null
let opener: HTMLElement | undefined
const listeners = new Set<() => void>()
const changed = () => { for (const l of [...listeners]) l() }

export const newBedMenu = {
  /** Open the machine list under `from` (the ribbon button), or at the window's top left. */
  open(from?: HTMLElement | null): void {
    const box = from?.getBoundingClientRect()
    at = box ? { x: box.left, y: box.bottom } : { x: 16, y: 96 }
    opener = from ?? undefined
    changed()
  },
  close(): void { if (at !== null) { at = null; changed() } },
  /** The button it opened from (focus goes back there). */
  opener: (): HTMLElement | undefined => opener,
  isOpen: (): boolean => at !== null,
  /** Where it is open (null: closed). */
  at: (): { x: number; y: number } | null => at,
  subscribe(l: () => void): () => void { listeners.add(l); return () => { listeners.delete(l) } },
}

/** The machine entries of New bed, in the kit menu's shape. */
export function machineItems(): ContextMenuItem[] {
  return bedMachineChoices().map(m => ({
    id: `machine-${m.id}`, label: m.name, testId: `new-bed-machine-${m.id}`, run: () => { void newBedOn(m) },
  }))
}
