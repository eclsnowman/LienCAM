// Step 6: simulate every operation, stock removal on, to the end of the timeline.
import { assert, waitUntil } from '../lib/harness.mjs'

/** STEP 6 (New UI: Toolpath > Simulate, the playback strip under the view). */
export async function simulateToEnd(ctx) {
  const { journey } = ctx
  const page = journey.page
  await page.getByTestId('ui2-tab-toolpath').click()
  await page.getByTestId('sim-mode-simulate').click()
  await page.getByTestId('sim-strip').waitFor({ timeout: 30_000 })
  const removal = page.getByTestId('sim-ribbon-stock-removal')
  await removal.waitFor({ timeout: 30_000 })
  if ((await removal.getAttribute('aria-pressed')) !== 'true') await removal.click()
  // The fastest speed the strip offers (100x when it has it).
  const speed = page.getByTestId('sim-strip-speed').locator('select')
  const options = await speed.locator('option').evaluateAll((os) => os.map((o) => ({ value: o.value, label: o.textContent.trim() })))
  const fastest = options.find((o) => /^100\s*[x×]/i.test(o.label)) ?? options.at(-1)
  if (fastest) await speed.selectOption(fastest.value)
  const slider = page.getByTestId('sim-strip-scrubber')
  await waitUntil(async () => Number(await slider.evaluate((e) => e.max)) > 0, { timeout: 60_000, what: 'the simulation timeline to fill' }).catch(() => {})
  const max = Number(await slider.evaluate((e) => e.max))
  assert(max > 0, `the simulation timeline is empty (max ${max})`)
  journey.log(`SIMULATE timeline ${(await page.getByTestId('sim-strip-total').innerText()).trim()} at ${fastest?.label ?? 'default speed'}`)
  await page.getByTestId('sim-strip-play').click()
  let tookMid = false
  await waitUntil(async () => {
    const value = Number(await slider.evaluate((e) => e.value))
    if (!tookMid && value > max / 2) {
      tookMid = true
      await journey.scene('simulate-mid-cut')
      await journey.shot('step-06a-simulate-mid-cut')
    }
    return value >= max - 1
  }, { timeout: 600_000, interval: 500, what: 'the simulation to reach the end of its timeline' })
  await page.waitForTimeout(1_500)
  journey.log(`SIMULATE ended at ${(await page.getByTestId('sim-strip-time').innerText()).trim()}`)
  ctx.data.simulationSeconds = max / 1000
  await page.getByTestId('sim-mode-toolpaths').click()
}
