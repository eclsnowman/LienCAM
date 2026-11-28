// Types for the New UI capture drivers (newui.mjs) that TypeScript tests import.
import type { Page } from 'playwright'

export function waitForShell(page: Page, timeout?: number): Promise<void>
export function openKit(page: Page, file: string, options?: { projectId?: string; machine?: string }): Promise<void>
export function enterTab(page: Page, id: string): Promise<void>
export function waitForToolpaths(page: Page, timeout?: number): Promise<void>
