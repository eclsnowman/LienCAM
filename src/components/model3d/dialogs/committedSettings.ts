import { useCallback, useRef } from 'react'
import type { FeatureDag } from '../../../doc'

// Session defaults belong to the live document, not to a mounted dialog or a saved feature.
// Each dialog names its reusable settings explicitly; current picks and generated names stay fresh.
const committed = new WeakMap<FeatureDag, Map<string, Readonly<Record<string, unknown>>>>()

export function committedDialogSetting<T>(dag: FeatureDag, tool: string, field: string, fallback: T): T {
  const saved = committed.get(dag)?.get(tool)
  return saved !== undefined && Object.hasOwn(saved, field) ? saved[field] as T : fallback
}

export function rememberDialogSettings(dag: FeatureDag, tool: string, settings: Readonly<Record<string, unknown>>): void {
  let tools = committed.get(dag)
  if (tools === undefined) { tools = new Map(); committed.set(dag, tools) }
  tools.set(tool, structuredClone(settings))
}

export function resizeHoleDefault(dag: FeatureDag | undefined, field: 'depth' | 'move' | undefined, fallback: string, step?: 'counterbore'): string {
  return dag === undefined ? fallback : committedDialogSetting(dag, `resize-hole:${field ?? 'diameter'}:${step ?? 'pilot'}`, 'draft', fallback)
}

export function rememberResizeHole(dag: FeatureDag | undefined, field: 'depth' | 'move' | undefined, draft: string, step?: 'counterbore'): void {
  if (dag === undefined) return
  rememberDialogSettings(dag, `resize-hole:${field ?? 'diameter'}:${step ?? 'pilot'}`, { draft })
  if (field !== 'move') rememberDialogSettings(dag, 'resize-hole', { field })
}

export function useCommittedDialogSettings(dag: FeatureDag | undefined, tool: string, editing: boolean) {
  const saved = useRef(dag === undefined ? undefined : committed.get(dag)?.get(tool)).current
  const initial = <T,>(field: string, fallback: T): T =>
    !editing && saved !== undefined && Object.hasOwn(saved, field) ? saved[field] as T : fallback
  const remember = useCallback((settings: Readonly<Record<string, unknown>>): void => {
    if (dag !== undefined) rememberDialogSettings(dag, tool, settings)
  }, [dag, tool])
  return { initial, remember }
}
