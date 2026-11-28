import type { Page } from 'playwright'
export function chooseBrowserControlView(page: Page, view: string): Promise<void>
export function closeBrowserHome(page: Page): Promise<void>
export function revealBrowserPost(page: Page, mode?: 'combined' | 'separate'): Promise<void>
