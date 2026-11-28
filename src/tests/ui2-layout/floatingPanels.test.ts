// Owner approved the floating-panel mockup on 2026-11-07, 11:13 AM Central:
// "Build it". Content-height cards over a full canvas supersede fixed columns.
import path from 'node:path'
import { chromium, type Page } from 'playwright'
import { expect, it } from 'vitest'
import { withViteCaptureServer } from '../../../tools/capture/lib/provenance.mjs'
import { closeHomeWindow, dismissMachineModal } from '../../../tools/capture/lib/harness.mjs'

// P4-80: operation-card sections are a one-open accordion. Set a state, do not
// toggle two captions and infer from their order that the card is collapsed.
async function sectionState(page: Page, group: string | null) {
  expect(await page.locator('.opcard .kit-card-header').filter({ hasText: 'Thread Mill 3' }).count()).toBe(1)
  const headers = page.locator('.opcard .opschema-form > .kit-section > .kit-section-header')
  expect(await headers.count()).toBeGreaterThan(0)
  for (const header of await headers.all()) {
    const id = await header.locator('..').getAttribute('data-testid')
    if (id !== `opschema-group-${group}` && await header.getAttribute('aria-expanded') === 'true') await header.click()
  }
  if (group !== null) {
    const header = page.getByTestId(`opschema-group-${group}`).locator('> .kit-section-header')
    if (await header.getAttribute('aria-expanded') !== 'true') await header.click()
  }
  await expect.poll(() => headers.evaluateAll(elements => elements
    .filter(el => el.getAttribute('aria-expanded') === 'true')
    .map(el => el.parentElement!.getAttribute('data-testid')))).toEqual(group === null ? [] : [`opschema-group-${group}`])
  await page.waitForTimeout(300)
}

async function scene(page: Page) {
  return page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('.ui2-cam[data-active="true"]')!
    const canvas = root.querySelector('canvas')!
    const box = (el: Element) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } }
    return {
      work: box(root), canvas: box(canvas), view: box(root.querySelector(':scope > .ui2-view')!),
      panels: [...root.querySelectorAll(':scope > .ui2-panelslot')].map(slot => {
        const card = slot.querySelector('.kit-card')!, body = slot.querySelector('.kit-card-body')!
        const footer = slot.querySelector('.kit-card-footer')
        return { slot: box(slot), card: box(card), body: box(body), footer: footer ? box(footer) : null,
          scroll: [...slot.querySelectorAll('.kit-card-body,.ui2-sections')].filter(e => e.scrollHeight > e.clientHeight + 1)
            .map(e => getComputedStyle(e).overflowY) }
      }),
    }
  })
}

it('floats content-height cards, scrolls at the cap, keeps framing and routes pointers across the full canvas', async () => {
  await withViteCaptureServer({ port: 4698, repoRoot: path.resolve('.') }, async ({ baseUrl }) => {
    const browser = await chromium.launch({ headless: true })
    try {
      const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
      await page.goto(`${baseUrl}?newui=1&dev=1`)
      await page.waitForFunction('!!window.__camStore')
      await dismissMachineModal(page)
      await closeHomeWindow(page)
      await page.getByTestId('ui2-home').click()
      const chooser = page.waitForEvent('filechooser')
      await page.getByTestId('ui2-home-open').click()
      await (await chooser).setFiles(path.resolve('examples/01-fixture-plate/fixture-plate.camproject'))
      await page.locator('.ui2-docname-text').filter({ hasText: '01 Fixture plate' }).waitFor()
      await page.getByRole('tab', { name: /Toolpath/ }).click()
      await page.getByText('Thread Mill 3', { exact: true }).first().click()
      await page.locator('.opcard .kit-card-header').filter({ hasText: 'Thread Mill 3' }).waitFor()
      await page.waitForTimeout(1500)
      if (process.env.FLOATING_PANELS_NEGATIVE_CONTROL === '1') {
        await page.locator('.ui2-cam[data-active="true"]').evaluate(el => el.setAttribute('data-floating', 'false'))
      }
      await sectionState(page, 'heights')
      const expanded = await scene(page)
      // Same live camera points before and after content changes, no camera reset.
      const points = () => page.evaluate<{ x: number; y: number }>(`window.__cncViewport.worldToScreen(80,18,16)`)
      const before = await points()
      await sectionState(page, null)
      const collapsed = await scene(page)
      console.log('[p4-80] explicit heights-open -> all-folded card heights', expanded.panels[1].card.height, collapsed.panels[1].card.height)
      expect(collapsed.panels[1].card.height).toBeLessThan(expanded.panels[1].card.height - 100)
      const after = await points()
      expect(after.x).toBeCloseTo(before.x, 6)
      expect(after.y).toBeCloseTo(before.y, 6)
      expect(collapsed.panels[1].footer!.y).toBeCloseTo(collapsed.panels[1].body.y + collapsed.panels[1].body.height, 0)
      const edge = await page.getByTestId('ui2-card-properties-edge').boundingBox()
      expect(edge!.height).toBeCloseTo(collapsed.panels[1].card.height, 0)
      // Workspace/card changes keep the same shared CAM camera framing.
      for (const mode of ['Setup', 'Toolpath']) {
        await page.getByRole('tab', { name: new RegExp(mode) }).click()
        await page.waitForTimeout(300)
        const at = await points()
        expect(at.x).toBeCloseTo(before.x, 6)
        expect(at.y).toBeCloseTo(before.y, 6)
      }
      await sectionState(page, null)
      // Listen to actual canvas events: cards intercept; newly exposed space does not.
      await page.evaluate(`window.__canvasPresses=0;document.querySelector('.ui2-cam[data-active="true"] canvas').addEventListener('pointerdown',()=>window.__canvasPresses++)`)
      await page.mouse.click(collapsed.panels[0].card.x + 80, collapsed.panels[0].card.y + 10)
      expect(await page.evaluate('window.__canvasPresses')).toBe(0)
      const x = collapsed.work.x + 40, y = collapsed.work.y + collapsed.work.height - 180
      expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName, { x, y })).toBe('CANVAS')
      await page.mouse.click(x, y)
      expect(await page.evaluate('window.__canvasPresses')).toBe(1)
      const zoomBefore = await page.evaluate('window.__cncViewport.getCamera().zoom')
      await page.mouse.wheel(0, -120)
      await page.waitForTimeout(400)
      expect(await page.evaluate('window.__cncViewport.getCamera().zoom')).not.toBe(zoomBefore)
      const targetBefore = await page.evaluate('window.__cncViewport.controls.target.toArray()')
      await page.mouse.move(x,y)
      await page.mouse.down({ button: 'middle' })
      await page.mouse.move(x + 30,y - 20,{ steps: 5 })
      await page.mouse.up({ button: 'middle' })
      await page.waitForTimeout(400)
      expect(await page.evaluate('window.__cncViewport.controls.target.toArray()')).not.toEqual(targetBefore)
      const poseBefore = await page.evaluate('window.__cncViewport.getCamera().quaternion.toArray()')
      await page.mouse.down({ button: 'right' })
      await page.mouse.move(x + 60,y - 40,{ steps: 5 })
      await page.mouse.up({ button: 'right' })
      await page.waitForTimeout(400)
      expect(await page.evaluate('window.__cncViewport.getCamera().quaternion.toArray()')).not.toEqual(poseBefore)
      // The real blank-canvas press above clears selection. Restore this card's
      // identity before measuring its scale/overflow contract.
      await page.getByText('Thread Mill 3', { exact: true }).first().click()
      await sectionState(page, null)
      // Target sizes and scale ends: card/canvas bounds, scroll ownership, rails.
      for (const scale of ['1', '0.75', '1.5']) {
        await page.getByTestId('ui2-scale-select').locator('select').selectOption(scale)
        for (const [width, height] of [[1024,600],[1280,720],[1920,1080],[3840,2160]]) {
          await page.setViewportSize({ width, height })
          await page.waitForTimeout(250)
          const m = await scene(page)
          const rail = page.getByTestId('ui2-card-browser')
          if (await rail.getAttribute('data-railed') === 'true') {
            expect(await page.getByTestId('ui2-browser').isVisible()).toBe(false)
            await page.getByTestId('ui2-rail-button').click()
            expect(await page.getByTestId('ui2-browser').isVisible()).toBe(true)
            await page.keyboard.press('Escape')
          }
          // Owner 11-07 ("make the panels be their own boundary, not add another artificial one"): the canvas
          // runs edge to edge, over the work area's own margin on every side.
          // ...so the view reaches past the work area by the same margin on all four sides (measured on
          // screen, which holds at every interface scale).
          const out = [m.work.x - m.view.x, m.view.x + m.view.width - (m.work.x + m.work.width),
            m.work.y - m.view.y, m.view.y + m.view.height - (m.work.y + m.work.height)]
          for (const d of out) expect(d, JSON.stringify({ scale, width, height, out })).toBeGreaterThanOrEqual(4)
          expect(Math.max(...out) - Math.min(...out), JSON.stringify({ scale, width, height, out })).toBeLessThanOrEqual(1)
          expect(Math.abs(m.canvas.width - m.view.width)).toBeLessThanOrEqual(4)
          for (const p of m.panels.filter(p => p.card.width > 0)) {
            expect(p.card.y + p.card.height).toBeLessThanOrEqual(m.work.y + m.work.height + 2)
            for (const overflow of p.scroll) expect(overflow).toMatch(/auto|scroll/)
            if (p.footer) expect(p.footer.y + p.footer.height).toBeLessThanOrEqual(p.card.y + p.card.height + 2)
          }
        }
      }
      await page.getByTestId('ui2-scale-select').locator('select').selectOption('1')
      // With one section open, 720px no longer needs a scrollport. Exercise the
      // cap at the existing shortest target, without changing the bounds oracle.
      await page.setViewportSize({ width: 1024, height: 600 })
      await sectionState(page, 'heights')
      const capped = await scene(page)
      console.log('[p4-80] capped card/work heights and overflow owners', capped.panels[1].card.height, capped.work.height, capped.panels[1].scroll)
      expect(capped.panels[1].card.height).toBeCloseTo(capped.work.height, 0)
      expect(capped.panels[1].scroll.length).toBeGreaterThan(0)
      // Owner 2026-11-08: Simulate uses this exact shell too, including content height,
      // edge resize, fold tab and the open rail's obstacle for Show.
      await page.setViewportSize({ width: 1280, height: 720 })
      await page.getByTestId('sim-mode-simulate').click()
      await page.getByTestId('sim-card').waitFor()
      await page.getByTestId('sim-strip-play').click()
      await expect.poll(() => page.getByTestId('sim-strip-play').getAttribute('aria-label')).toBe('Pause')
      for (const [width, height] of [[1920, 1080], [3840, 2000]]) {
        await page.setViewportSize({ width, height })
        await page.waitForTimeout(300)
        const sim = await scene(page)
        expect(sim.view.x).toBe(0)
        expect(sim.view.width).toBe(width)
        expect(sim.canvas.width).toBeCloseTo(sim.view.width, 0)
        for (const panel of sim.panels) expect(panel.card.height).toBeLessThan(sim.work.height - 50)
        const resize = page.getByTestId('ui2-card-properties-edge')
        const initial = Number(await resize.getAttribute('aria-valuenow'))
        await resize.press('ArrowLeft')
        expect(Number(await resize.getAttribute('aria-valuenow'))).toBe(initial + 8)
        await resize.dblclick()
        await page.getByTestId('ui2-card-properties-fold').click()
        const slot = page.getByTestId('ui2-card-properties')
        await page.getByTestId('ui2-card-properties-rail').hover()
        await expect.poll(() => slot.getAttribute('data-open')).toBe('true')
        const flyout = await slot.locator('.kit-card').boundingBox()
        const show = await page.getByTestId('ui2-showcard').boundingBox()
        expect(show!.x + show!.width).toBeLessThanOrEqual(flyout!.x)
        await page.mouse.move(width / 2, height - 200)
        await expect.poll(() => slot.getAttribute('data-open')).toBe('false')
        await page.getByTestId('ui2-card-properties-rail-open').click()
      }
      await page.getByTestId('sim-strip-play').click()
    } finally { await browser.close() }
  })
}, 240_000)
