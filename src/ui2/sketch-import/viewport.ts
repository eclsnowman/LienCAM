// WO-3309: the viewport calls this lane makes, through the handle the viewport publishes
// (window.__cncViewport), the same handle the Setup tree uses for these flows today.
import type { Loop2D } from '../../types'
import type { DeriveViewport } from '../../lib/sketch/import/derive'

type Frame = { origin: { x: number; y: number; z: number }; xAxis: { x: number; y: number; z: number }; yAxis: { x: number; y: number; z: number } }

export interface OptimizationPreviewHandle {
  showOptimizationPreview?(partId: string, before: Loop2D[], after: Loop2D[], frame?: Frame): void
  hideOptimizationPreview?(): void
}

function handle(): unknown {
  return (window as unknown as Record<string, unknown>).__cncViewport ?? null
}

export function optimizationPreview(): OptimizationPreviewHandle | null {
  return handle() as OptimizationPreviewHandle | null
}

export function deriveViewport(): DeriveViewport | null {
  return handle() as DeriveViewport | null
}
