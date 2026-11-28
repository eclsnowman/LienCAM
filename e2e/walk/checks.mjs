// Small readings the walk makes of the live app: what the screen says and what
// it lights up. Each check records PASS or FAIL with what it saw; a failed check
// never stops the workflow (the walk goes on the way a person would work around
// it, so one break does not hide the next).
import path from 'node:path'
import sharp from 'sharp'
import { slug, waitUntil } from '../lib/harness.mjs'

/** The words on screen, one line. */
export async function screenText(page) {
  return (await page.locator('body').innerText()).replace(/\s+/g, ' ')
}

/** Highlight pixels (the orange hover/selection colour) in a box around a screen point. */
export async function litPixels(page, x, y, half = 14) {
  const clip = { x: Math.max(0, x - half), y: Math.max(0, y - half), width: half * 2, height: half * 2 }
  const png = await page.screenshot({ clip })
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true })
  let lit = 0
  for (let i = 0; i < data.length; i += info.channels) {
    const r = data[i], g = data[i + 1], b = data[i + 2]
    if (r > 200 && g > 90 && g < 215 && b < 120 && r - b > 110) lit++
  }
  return lit
}

/** Design > Inspect > Mass: the body volume in mm^3 (the card stays open, as a person leaves it). */
export async function bodyVolume(page) {
  const value = page.getByTestId('model-inspect-mass').getByTestId('mass-volume-value')
  if (!(await value.isVisible().catch(() => false))) {
    await page.getByTestId('ui2-group-model-inspect').getByRole('button').last().click()
    await page.getByRole('menuitem', { name: 'Mass', exact: true }).click()
  }
  await value.waitFor({ timeout: 30_000 })
  await page.waitForTimeout(1_000)
  return Number((await value.innerText()).replace(/[^0-9.]/g, ''))
}

/** Close the Mass card if it is open (its X), as a person does to free the properties card. */
export async function closeMassCard(page) {
  const card = page.getByTestId('model-inspect-card')
  if (!(await card.isVisible().catch(() => false))) return false
  const close = card.getByRole('button', { name: /close/i }).first()
  if (await close.isVisible().catch(() => false)) await close.click()
  else await page.mouse.click(1645, 165) // the card's X in the fixed 1680x979 view
  await card.waitFor({ state: 'detached', timeout: 5_000 }).catch(() => {})
  return true
}

/** Move the pointer there and let the hover settle. */
export async function hover(page, [x, y], ms = 900) {
  await page.mouse.move(x, y, { steps: 4 })
  await page.waitForTimeout(ms)
}

export async function waitForText(page, pattern, timeout = 15_000) {
  return waitUntil(async () => pattern.test(await screenText(page)), { timeout, what: `the screen to say ${pattern}` })
    .then(() => true, () => false)
}

/** Collects the checks of one walk. */
export class Checks {
  constructor(journey) {
    this.journey = journey
    this.list = []
  }

  /** Record one check; a FAIL gets its own picture of that moment. */
  async record(id, ok, saw) {
    const entry = { id, status: ok ? 'PASS' : 'FAIL', saw: String(saw ?? '').slice(0, 400), png: null }
    if (!ok && this.journey.page) {
      try {
        const file = path.join(this.journey.outDir, `check-${slug(id)}.png`)
        await this.journey.page.screenshot({ path: file })
        entry.png = path.basename(file)
      } catch (error) {
        this.journey.log(`CHECK ${id} picture failed: ${error}`)
      }
    }
    this.journey.log(`CHECK ${id} ${entry.status} ${entry.saw}`)
    console.log(`CHECK ${entry.status} ${id}${ok ? '' : ` - ${entry.saw}`}`)
    this.list.push(entry)
    return ok
  }

  /** A check whose reading itself threw (a control was missing): FAIL with the reason. */
  async attempt(id, fn) {
    try {
      const [ok, saw] = await fn()
      return this.record(id, ok, saw)
    } catch (error) {
      return this.record(id, false, `could not read: ${String(error?.message ?? error).split('\n')[0]}`)
    }
  }
}
