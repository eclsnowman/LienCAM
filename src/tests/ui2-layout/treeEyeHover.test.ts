import { closeBrowserHome } from '../support/newUiBrowser.mjs'
// Owner, 2026-11-07 11:47 AM Central: hover eyes again; hidden items keep a grey eye-off.
// Exercise the real project opener, tree actions, store and browser CSS at both requested sizes.
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { chromium, type Locator, type Page } from 'playwright'
import { expect, it } from 'vitest'
import { CHROMIUM_CAPTURE_ARGS, dismissMachineModal, withViteCaptureServer } from '../../../tools/capture/lib/harness.mjs'

const app = (page: Page, body: string) => page.evaluate(`(async () => { const load = m => import(m); ${body} })()`)
const evidence = path.resolve('.test-scratch/src/tests/evidence/tree-eye-hover')

it('keeps grey hidden eyes after row info, reveals visible eyes only on hover/focus, and toggles the store', async () => {
  const capture = process.env.TREE_EYE_CAPTURE === '1'
  if (capture) mkdirSync(evidence, { recursive: true })
  const measurements: unknown[] = []
  // A layout assertion must keep its page context while lazy modules load.
  // Live reload can otherwise navigate away during a production-store action.
  await withViteCaptureServer({ port: 4681, repoRoot: path.resolve('.'), watch: false }, async ({ baseUrl }) => {
    const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS })
    try {
      const newPage = async () => {
        const next = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
        next.setDefaultTimeout(30_000)
        await next.goto(`${baseUrl}?newui=1`)
        await next.getByTestId('ui2-view').waitFor({ timeout: 180_000 })
        await closeBrowserHome(next)
        await dismissMachineModal(next)
        return next
      }
      let page = await newPage()
      const open = async (file: string) => {
        await app(page, `await (await load('/src/lib/projectOpen/actions.ts')).openProjectText(await (await fetch('/examples/${file}')).text(), '${path.basename(file)}')`)
        await page.getByTestId('project-open-indicator').waitFor({ state: 'detached', timeout: 180_000 })
        await dismissMachineModal(page)
      }
      const rest = async () => {
        await page.mouse.move(0, 0)
        await page.evaluate(() => (document.activeElement as HTMLElement)?.blur())
      }
      const shown = async (eye: Locator, value: boolean) => expect(await eye.isVisible()).toBe(value)
      const hoverAndFocus = async (eye: Locator) => {
        const row = eye.locator('xpath=ancestor::*[@role="treeitem"][1]')
        await rest()
        await shown(eye, false)
        // A selected row at rest must also keep the visible eye tucked away.
        await row.click()
        await rest()
        await shown(eye, false)
        await row.hover()
        await shown(eye, true)
        await rest()
        await row.focus()
        await shown(eye, true)
        await rest()
        await shown(eye, false)
      }
      const hidden = async (eye: Locator, name: string, suppressed = false) => {
        await rest()
        await shown(eye, true)
        expect(await eye.getAttribute('aria-label')).toBe(suppressed ? 'Enable' : `Show ${name}`)
        const style = await eye.evaluate(el => {
          const row = el.closest('.kit-browserrow')!
          const cs = getComputedStyle(el)
          // Resolve the token to a colour for comparison, including themes using hex values.
          const probe = document.createElement('span')
          probe.style.color = 'var(--tx3)'
          el.appendChild(probe)
          const grey = getComputedStyle(probe).color
          probe.remove()
          return { color: cs.color, grey, muted: row.getAttribute('data-muted'),
            off: !!el.closest('[data-eye-off-button], .ui2-model-eye-off, [data-glyph="suppress"][data-off="true"]') }
        })
        expect(style).toMatchObject({ muted: 'true', off: true })
        expect(style.color).toBe(style.grey)
      }
      const checkLayout = async (scene: string, width: number, height: number, target?: Locator) => {
        await page.setViewportSize({ width, height })
        // ResizeObserver updates forced rails on the render frame. Inspecting
        // the previous layout can click no rail and then measure a tucked card.
        await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
        const rail = page.locator('[data-ui2-card="browser"] .ui2-rail-button:visible')
        if (await rail.count()) await rail.click()
        if (target) await target.scrollIntoViewIfNeeded()
        await rest()
        const rows = await page.locator('[data-ui2-card="browser"] .kit-browserrow').evaluateAll(elements => elements
          .filter(el => el.getBoundingClientRect().height > 0)
          .map(row => {
            const bounds = row.getBoundingClientRect()
            const eyes = [...row.querySelectorAll<HTMLElement>('[data-eye-off-button], .ui2-model-eye-off, .ui2-row-icon[data-glyph="suppress"][data-off="true"]')]
              .filter(el => el.getBoundingClientRect().width > 0)
            return { id: row.getAttribute('data-testid'), eyes: eyes.map(el => {
              const eye = el.getBoundingClientRect()
              const info = [...row.querySelectorAll('.kit-browserrow-name, .kit-browserrow-meta, .kit-browserrow-status')]
                .map(el => ({ text: el.textContent, right: el.getBoundingClientRect().right }))
              return { left: eye.left, right: eye.right, rowRight: bounds.right, info }
            }) }
          }))
        measurements.push({ scene, width, height, rows })
        expect(rows.flatMap(row => row.eyes).length, `${scene} ${width}x${height}`).toBeGreaterThan(0)
        for (const row of rows) for (const eye of row.eyes) {
          expect(eye.right, row.id ?? '').toBeLessThanOrEqual(eye.rowRight + 1)
          for (const info of eye.info) expect(info.right, `${row.id}: ${info.text}`).toBeLessThanOrEqual(eye.left + 1)
        }
        if (capture) await page.screenshot({ path: path.join(evidence, `${scene}-${width}.png`) })
      }

      await open('07-relief-medallion/relief-medallion.camproject')
      await page.getByTestId('ui2-tab-setup').click()
      const setupId = await app(page, 'return window.__camStore.getState().project.activeSetupId')
      const setupEye = page.getByTestId(`browser-action-visible-setup:${setupId}`)
      await hoverAndFocus(setupEye)
      await setupEye.locator('xpath=ancestor::*[@role="treeitem"][1]').hover()
      await setupEye.click()
      expect(await app(page, `return window.__camStore.getState().project.hiddenObjects?.includes('setup:${setupId}')`)).toBe(true)
      await hidden(setupEye, 'Setup 1')
      // A single click restores visibility; leave it hidden for the requested capture.
      await setupEye.click()
      expect(await app(page, `return window.__camStore.getState().project.hiddenObjects?.includes('setup:${setupId}') ?? false`)).toBe(false)
      await setupEye.click()
      const partEye = page.locator('button[data-testid^="browser-action-visible-part:"]').first()
      await partEye.locator('xpath=ancestor::*[@role="treeitem"][1]').hover()
      const partName = (await partEye.getAttribute('aria-label'))!.replace(/^Hide /, '')
      const partId = (await partEye.getAttribute('data-testid'))!.replace('browser-action-visible-part:', '')
      await partEye.click()
      expect(await app(page, `return window.__camStore.getState().project.geometry.find(g => g.id === '${partId}').hidden`)).toBe(true)
      await hidden(partEye, partName)
      for (const [w, h] of [[1920, 1080], [1024, 600]]) await checkLayout('setup-relief-medallion-hidden', w, h)
      await page.setViewportSize({ width: 1920, height: 1080 })
      const stockEye = page.getByTestId(`browser-action-visible-setup-stock:${setupId}`)
      await stockEye.locator('xpath=ancestor::*[@role="treeitem"][1]').hover()
      if (capture) await page.screenshot({ path: path.join(evidence, 'setup-visible-row-hover-1920.png') })

      await page.close()
      page = await newPage()
      await open('03-soft-jaws/soft-jaws.camproject')
      await page.getByTestId('ui2-tab-design').click()
      await app(page, `(await load('/src/ui2/context-menu/editPart.ts')).design.editPart({ partId: 'legacy', partKind: 'model-item' })`)
      await page.waitForFunction(`import('/src/ui2/model/modelPort.ts').then(m => !m.modelPort().snapshot().loading && m.modelPort().snapshot().bodies.length > 0)`, null, { timeout: 180_000 })
      await page.getByTestId('ui2-part-opening').waitFor({ state: 'detached', timeout: 180_000 })
      const bodyId = await app(page, `return (await load('/src/ui2/model/modelPort.ts')).modelPort().snapshot().bodies[0].id`)
      const bodyEye = page.getByTestId(`model-body-visible-${bodyId}`)
      const bodyName = String(await app(page, `return (await load('/src/ui2/model/modelPort.ts')).modelPort().snapshot().bodies[0].name`))
      await hoverAndFocus(bodyEye)
      await page.getByTestId(`model-body-${bodyId}`).hover()
      await bodyEye.click()
      expect(await app(page, `return (await load('/src/ui2/model/modelPort.ts')).modelPort().snapshot().bodies[0].visible`)).toBe(false)
      await hidden(bodyEye, bodyName)
      await bodyEye.click()
      expect(await app(page, `return (await load('/src/ui2/model/modelPort.ts')).modelPort().snapshot().bodies[0].visible`)).toBe(true)
      await bodyEye.click()
      await page.getByTestId('model-group-origin').click()
      const originEye = page.getByTestId('model-origin-eye-axis:Z')
      await hoverAndFocus(originEye)
      await page.getByTestId('model-origin-axis:Z').hover()
      await originEye.click()
      expect(await app(page, `return (await load('/src/store/uiPrefs.ts')).useUiPrefs.getState().workbenchHiddenGenesisIds.includes('axis:Z')`)).toBe(true)
      await hidden(originEye, 'Z axis')
      for (const [w, h] of [[1920, 1080], [1024, 600]]) await checkLayout('design-project-model-soft-jaws-hidden', w, h, page.getByTestId(`model-body-${bodyId}`))

      await page.setViewportSize({ width: 1920, height: 1080 })
      await page.getByTestId('ui2-tab-toolpath').click()
      const opId = await app(page, 'return window.__camStore.getState().project.setups[0].operations[0].id')
      const opEye = page.getByTestId(`ui2-op-suppress-${opId}`)
      await hoverAndFocus(opEye)
      await page.getByTestId(`ui2-op-${opId}`).hover()
      await opEye.click()
      expect(await app(page, 'return window.__camStore.getState().project.setups[0].operations[0].enabled')).toBe(false)
      await hidden(opEye, 'Face 1', true)
      for (const [w, h] of [[1920, 1080], [1024, 600]]) await checkLayout('toolpath-soft-jaws-hidden', w, h)
      await opEye.click()
      expect(await app(page, 'return window.__camStore.getState().project.setups[0].operations[0].enabled')).toBe(true)
    } finally { await browser.close() }
  })
  if (capture) writeFileSync(path.join(evidence, 'measurements.json'), JSON.stringify(measurements, null, 2) + '\n')
}, 600_000)
