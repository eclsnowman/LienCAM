import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { withViteCaptureServer, CHROMIUM_CAPTURE_ARGS } from '../../../tools/capture/lib/harness.mjs'

const phase = process.argv[2] || 'before'
const out = path.resolve('.test-scratch/src/tests/evidence/machine-onboard')
const shots = {}
const source = {
  commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  diffSha256: createHash('sha256').update(execFileSync('git', ['diff', '--', 'src/components', 'src/lib', 'src/ui2'])).digest('hex'),
}
await withViteCaptureServer({ port: phase === 'before' ? 15297 : 15300, repoRoot: process.cwd(), timeoutMs: 300000 }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS })
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 })
  try {
    await page.goto(new URL('?newui=1', baseUrl).href)
    await page.waitForFunction(() => !!window.__camStore)
    await page.evaluate(async () => {
      const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
      useUiPrefs.getState().setUiColorMode('dark')
      const { useProjectPicker } = await import('/src/lib/projectOpen/picker.ts')
      useProjectPicker.getState().close()
      const { openMachineWindow } = await import('/src/ui2/machine/windowState.ts')
      window.__camStore.setState({ machineChoiceRequired: false })
      openMachineWindow()
    })
    const shot = async name => {
      const target = path.join(out, `${name}-${phase}.png`)
      fs.rmSync(target, { force: true })
      await page.screenshot({ path: target })
      shots[name] = await page.evaluate(() => ({
        at: new Date().toISOString(),
        accept: document.querySelector('input[type=file][accept*=".json"]')?.getAttribute('accept'),
        visibleUseButtons: [...document.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Use this machine' && b.getClientRects().length && !b.closest('[hidden]')).length,
        controller: document.querySelector('[data-testid="machine-controller-select"]')?.value,
      }))
    }
    await page.getByTestId('machine-new').click()
    await page.getByTestId('machine-controller-select').waitFor()
    await shot('F1-library')
    const input = page.locator('input[type=file][accept*=".json"]').first()
    await page.getByTestId('machine-library-import').hover()
    await page.waitForTimeout(700)
    await shot('F2-import')
    if (phase === 'before') await page.locator('[data-tooltip="New machine"]').click()
    await page.getByTestId('machine-controller-select').selectOption('uccnc', { force: true })
    await page.waitForTimeout(300)
    await shot('F3-controller')
    // Dismiss the old mid-edit chooser only to reach the import report.
    await page.evaluate(() => window.__camStore.setState({ machineChoiceRequired: false }))
    await page.locator('input[type=file][accept*=".pro"]').first().setInputFiles(path.resolve('docs/machine/profiles/LienCNCV2.pro'))
    await page.getByTestId('uccnc-profile-local-source').waitFor()
    await shot('F4-preview')
    fs.writeFileSync(path.join(out, `${phase}-capture.json`), JSON.stringify({ phase, source, viewport: { width: 1600, height: 1000 }, shots }, null, 2))
  } finally { await browser.close() }
})
