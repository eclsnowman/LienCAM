// WO-3285 (UI M2 W1-H): the shell's own look settings: theme and interface scale. They live on
// keys of their own (the shipped preferences file belongs to another order) and are read when the
// shell mounts, so a changed or damaged value can only ever fall back to the default.
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { DEFAULT_UI2_THEME, isUi2ThemeId, type Ui2ThemeId } from '../../theme/tokens'
import { resolveUiScale } from '../../store/uiPrefs'
import { PERSISTED_USER_DATA_REGISTRY, readRegisteredLocalData, writeRegisteredLocalData } from '../../store/persistedKeys'
import type { PanelSide, PanelState } from './layout'

export const SHELL_THEME_KEY = PERSISTED_USER_DATA_REGISTRY.ui2ShellTheme.key
export const SHELL_SCALE_KEY = PERSISTED_USER_DATA_REGISTRY.ui2ShellScale.key

/** Interface scale choices, spec 5.1 rule 8: 75 % to 150 % and Auto. */
export const SCALE_CHOICES = ['auto', 0.75, 0.8, 0.9, 1, 1.25, 1.5] as const
export type ScaleChoice = (typeof SCALE_CHOICES)[number]
export const DEFAULT_SCALE_CHOICE: ScaleChoice = 'auto'

export function isScaleChoice(value: unknown): value is ScaleChoice {
  return (SCALE_CHOICES as readonly unknown[]).includes(value)
}

type ShellPrefId = 'ui2ShellTheme' | 'ui2ShellScale' | 'ui2ShellPanels' | 'ui2ColourSafe'

function read(id: ShellPrefId): string | null {
  try { return readRegisteredLocalData(id) } catch { return null }
}

function write(id: ShellPrefId, value: string): void {
  try { writeRegisteredLocalData(id, value) } catch { /* private window: this load only */ }
}

export function readTheme(): Ui2ThemeId {
  const stored = read('ui2ShellTheme')
  return isUi2ThemeId(stored) ? stored : DEFAULT_UI2_THEME
}

export function readScaleChoice(): ScaleChoice {
  const stored = read('ui2ShellScale')
  if (stored === 'auto') return 'auto'
  const n = Number(stored)
  return stored !== null && isScaleChoice(n) ? n : DEFAULT_SCALE_CHOICE
}

/** Store a theme choice through the settings registry (the Settings window's channel). */
export function writeTheme(theme: Ui2ThemeId): void { write('ui2ShellTheme', theme) }

/** WO-3374: whether the colour-blind safe palette is on (off unless turned on). */
export function readColourSafe(): boolean { return read('ui2ColourSafe') === '1' }
export function writeColourSafe(on: boolean): void { write('ui2ColourSafe', on ? '1' : '0') }

/** Store a scale choice through the settings registry (the Settings window's channel). */
export function writeScaleChoice(choice: ScaleChoice): void { write('ui2ShellScale', String(choice)) }

/** The scale the layout multiplies by: a fixed choice, or Auto from the window and pixel ratio. */
export function resolveScale(choice: ScaleChoice, windowWidth: number, pixelRatio: number): number {
  return choice === 'auto' ? resolveUiScale('auto', windowWidth, pixelRatio) : choice
}

export interface WindowSize { readonly width: number; readonly height: number; readonly pixelRatio: number }

function currentWindow(): WindowSize {
  return { width: window.innerWidth, height: window.innerHeight, pixelRatio: window.devicePixelRatio || 1 }
}

export function useWindowSize(): WindowSize {
  const [size, setSize] = useState(currentWindow)
  useEffect(() => {
    const sync = () => setSize(currentWindow())
    window.addEventListener('resize', sync)
    return () => window.removeEventListener('resize', sync)
  }, [])
  return size
}

export interface ShellPrefs {
  readonly theme: Ui2ThemeId
  setTheme(theme: Ui2ThemeId): void
  readonly scaleChoice: ScaleChoice
  setScaleChoice(choice: ScaleChoice): void
}

export function useShellPrefs(): ShellPrefs {
  const [theme, setThemeState] = useState(readTheme)
  const [scaleChoice, setScaleState] = useState(readScaleChoice)
  const setTheme = useCallback((next: Ui2ThemeId) => { setThemeState(next); write('ui2ShellTheme', next) }, [])
  const setScaleChoice = useCallback((next: ScaleChoice) => { setScaleState(next); write('ui2ShellScale', String(next)) }, [])
  return { theme, setTheme, scaleChoice, setScaleChoice }
}

// M3-B4: each workspace remembers its cards: the width the operator dragged and whether a card is
// folded to its rail. One key holds every workspace; a damaged or foreign value reads as nothing
// stored, so a card falls back to its M1 width, docked.
export const SHELL_PANELS_KEY = PERSISTED_USER_DATA_REGISTRY.ui2ShellPanels.key

export type WorkspacePanels = Readonly<Partial<Record<PanelSide, PanelState>>>
type PanelsByWorkspace = Readonly<Record<string, WorkspacePanels>>

function cleanPanel(raw: unknown): PanelState | undefined {
  if (raw === null || typeof raw !== 'object') return undefined
  const { width, folded } = raw as Record<string, unknown>
  const out: { width?: number; folded?: boolean } = {}
  if (typeof width === 'number' && Number.isFinite(width) && width > 0) out.width = width
  if (folded === true) out.folded = true
  return out.width === undefined && out.folded === undefined ? undefined : out
}

export function readPanels(): PanelsByWorkspace {
  let parsed: unknown
  try { parsed = JSON.parse(read('ui2ShellPanels') ?? 'null') } catch { return {} }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const out: Record<string, WorkspacePanels> = {}
  for (const [workspace, sides] of Object.entries(parsed as Record<string, unknown>)) {
    if (sides === null || typeof sides !== 'object') continue
    const entry: Partial<Record<PanelSide, PanelState>> = {}
    for (const side of ['browser', 'properties'] as const) {
      const panel = cleanPanel((sides as Record<string, unknown>)[side])
      if (panel) entry[side] = panel
    }
    if (Object.keys(entry).length > 0) out[workspace] = entry
  }
  return out
}

let panels: PanelsByWorkspace | null = null
const panelListeners = new Set<() => void>()
const NO_PANELS: WorkspacePanels = {}

function currentPanels(): PanelsByWorkspace {
  panels ??= readPanels()
  return panels
}

export const panelPrefs = {
  get: (workspace: string): WorkspacePanels => currentPanels()[workspace] ?? NO_PANELS,
  subscribe(listener: () => void): () => void {
    panelListeners.add(listener)
    return () => { panelListeners.delete(listener) }
  },
  /** Change one card of one workspace; `width: undefined` forgets the drag (back to the M1 width). */
  set(workspace: string, side: PanelSide, change: PanelState): void {
    const all = currentPanels()
    const merged = cleanPanel({ ...all[workspace]?.[side], ...change })
    const sides: Partial<Record<PanelSide, PanelState>> = { ...all[workspace] }
    if (merged) sides[side] = merged
    else delete sides[side]
    const next: Record<string, WorkspacePanels> = { ...all, [workspace]: sides }
    if (Object.keys(sides).length === 0) delete next[workspace]
    panels = next
    write('ui2ShellPanels', JSON.stringify(next))
    for (const listener of [...panelListeners]) listener()
  },
  /** Tests start from what storage holds. */
  reload(): void {
    panels = null
    for (const listener of [...panelListeners]) listener()
  },
}

export function useWorkspacePanels(workspace: string): WorkspacePanels {
  const get = () => panelPrefs.get(workspace)
  return useSyncExternalStore(panelPrefs.subscribe, get, get)
}
