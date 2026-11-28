// WO-3303: whether the Machine window is open and which page it shows. One small external store so
// the machine pill, the commands (`machine.open`, `machine.openDefinition`) and Control's definition
// door all open the same window without sharing a component tree.
import { useSyncExternalStore } from 'react'

/** The window's pages: the seven definition areas (DEF_GROUPS keys). The library is the list of
 *  machines above them in the window's left pane (WO-3321, M1 w2-machine). */
export const MACHINE_PAGES = ['overview', 'machine', 'spindle', 'outputs', 'probing', 'controller', 'allSettings'] as const
export type MachinePage = (typeof MACHINE_PAGES)[number]
export type DefinitionArea = MachinePage

export function isMachinePage(value: unknown): value is MachinePage {
  return typeof value === 'string' && (MACHINE_PAGES as readonly string[]).includes(value)
}

/** UI M3 lane C1: the pages of the window: the definition areas, then "On the table" (the kit). */
export type MachineWindowPage = MachinePage | 'kit'

export interface MachineWindowState {
  readonly open: boolean
  readonly page: MachineWindowPage
  /** The library record the window shows; null = the machine the project uses. */
  readonly machineId: string | null
  /** Home's "Add a machine": the window opens with the new-machine picker up (cleared once shown). */
  readonly newPicker?: boolean
}

let state: MachineWindowState = { open: false, page: 'overview', machineId: null }
const listeners = new Set<() => void>()

function set(next: MachineWindowState): void {
  state = next
  for (const l of [...listeners]) l()
}

export function getMachineWindowState(): MachineWindowState { return state }
export function subscribeMachineWindow(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export function useMachineWindowState(): MachineWindowState {
  return useSyncExternalStore(subscribeMachineWindow, getMachineWindowState, getMachineWindowState)
}

/** `machine.open`: the window on the project machine's Overview, the library listed beside it. */
export function openMachineWindow(): void { set({ open: true, page: 'overview', machineId: null }) }
/** `machine.openDefinition`: the window on one definition area (Overview when none is named). */
export function openMachineDefinition(area: DefinitionArea = 'overview', machineId: string | null = null): void {
  set({ open: true, page: area, machineId })
}
export function closeMachineWindow(): void { set({ open: false, page: 'overview', machineId: null }) }
export function setMachinePage(page: MachineWindowPage): void { set({ ...state, page }) }
/** UI M3 lane C1: the window on the project machine's "On the table" page (its kit). */
export function openMachineKit(): void { set({ open: true, page: 'kit', machineId: null }) }
export function setMachineWindowMachine(machineId: string | null): void { set({ ...state, machineId }) }
/** Home's "Add a machine": the Machine page with the preset picker already open. */
export function openMachineWindowForNew(): void { set({ open: true, page: 'overview', machineId: null, newPicker: true }) }
export function clearNewPicker(): void { if (state.newPicker) set({ ...state, newPicker: false }) }
