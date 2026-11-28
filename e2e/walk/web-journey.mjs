// The functional walk drives the app in a real Chromium against a Vite server of
// this checkout, so it needs no packaged build (the nightly preview install, R3,
// covers packaging). Everything else (steps, verdicts, pictures) is the
// fresh-PC journey's own harness.
import { chromium } from 'playwright'
import { Journey } from '../lib/harness.mjs'
import { CHROMIUM_CAPTURE_ARGS } from '../../tools/capture/lib/harness.mjs'

export const WALK_VIEW = { width: 1680, height: 979 }

export class WebJourney extends Journey {
  constructor({ baseUrl, outDir }) {
    super({ appPath: baseUrl, outDir, shots: false })
    this.baseUrl = baseUrl
    this.browser = null
  }

  async launchOnce() {
    this.log(`LAUNCH web ${this.baseUrl}`)
    const executablePath = process.env.PW_CHROMIUM || undefined
    this.browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS, ...(executablePath ? { executablePath } : {}) })
    const context = await this.browser.newContext({ viewport: WALK_VIEW, deviceScaleFactor: 1 })
    const page = await context.newPage()
    this.page = page
    page.on('console', (message) => {
      const type = message.type()
      const text = message.text()
      if (type === 'error') this.recordError('console.error', text)
      else this.log(`console.${type} ${text}`)
    })
    page.on('pageerror', (error) => this.recordError('pageerror', String(error?.stack ?? error)))
    page.on('crash', () => this.recordError('crash', 'renderer crashed'))
    await page.goto(this.baseUrl)
    await page.getByTestId('ui2-tab-setup').waitFor({ timeout: 180_000 })
    await page.waitForTimeout(1_500)
    return page
  }

  async close() {
    if (!this.browser) return
    this.log('CLOSE browser')
    const browser = this.browser
    this.browser = null
    this.page = null
    await browser.close().catch((error) => this.log(`close failed: ${error}`))
  }
}
