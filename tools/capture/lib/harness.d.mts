import type { Page } from 'playwright'

export { captureProvenancedScreenshot, withViteCaptureServer } from './provenance.mjs'
export const CHROMIUM_CAPTURE_ARGS: string[]
export function dismissMachineModal(page: Page): Promise<{
  dismissed: boolean
  hadModal: boolean
  viaButton: boolean
}>

export function closeHomeWindow(page: Page): Promise<void>

export const DEFAULT_STORE_STARTUP_TIMEOUT_MS: number
export function waitForCaptureStore(page: Page, options?: {
  timeoutMs?: number
  pageErrors?: string[]
  consoleErrors?: string[]
  serverOutput?: () => string
}): Promise<number>
