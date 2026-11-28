// Driver regressions. The Sandbox journey supplies the installed-app proof;
// these small DOM standins isolate the two operator interactions it missed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createOperation } from './cam-steps.mjs'
import { startSimulatorProgram } from './control-steps.mjs'

test('operation creation opens Tool and Geometry before reading their unmounted pickers', async () => {
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(1_000)
    await page.setContent(`
      <button data-testid="ui2-tab-toolpath">Toolpath</button>
      <button data-testid="ui2-ribbon-new-parallel_3d">Parallel</button>
      <div data-testid="operation-card">
        <button>More</button><button data-testid="operation-card-rename">Rename</button>
        <div data-testid="operation-card-name"><input></div>
        <section data-testid="opschema-group-tool">
          <button class="kit-section-header" aria-expanded="false" onclick="
            this.setAttribute('aria-expanded','true');
            this.insertAdjacentHTML('afterend', document.querySelector('#tool').innerHTML)
          ">Tool</button>
        </section>
        <section data-testid="opschema-group-geometry">
          <button class="kit-section-header" aria-expanded="false" onclick="
            this.setAttribute('aria-expanded','true');
            this.insertAdjacentHTML('afterend', document.querySelector('#geometry').innerHTML)
          ">Geometry</button>
        </section>
        <button onclick="document.body.dataset.part = document.querySelector('[data-testid=operation-card-part-select] select').value; this.parentElement.remove()">Create</button>
      </div>
      <template id="tool"><span data-testid="operation-card-tool-select"><select><option value="mill">End mill</option></select></span></template>
      <template id="geometry">
        <span data-testid="operation-card-geometry-name">Choose source</span>
        <span data-testid="operation-card-part-select"><select><option value="">Choose source</option><option value="solid">Curved part</option></select></span>
      </template>`)
    await createOperation({ page }, { name: 'Finish', type: 'Parallel Finish (3D)', tool: 'End mill', source: 'Curved part' })
    assert.equal(await page.locator('body').getAttribute('data-part'), 'solid')
  } finally { await browser.close() }
})

test('simulator start answers the manual first-tool prompt after work zero is set', async () => {
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage()
    await page.setContent(`
      <select data-testid="control-kind-select"><option value="simulator">Simulator</option></select>
      <span data-testid="control-state-chip">Idle</span>
      <div data-testid="control-console"></div>
      <button data-testid="control-cyclestart" onclick="
        this.dataset.presses = Number(this.dataset.presses || 0) + 1;
        if (this.dataset.presses === '1') document.querySelector('[data-testid=control-console]').textContent = 'T1 on line 4: fit T1, set its Z zero, then press CYCLE START.';
        else document.querySelector('[data-testid=control-state-chip]').textContent = 'Running';
      ">CYCLE START</button>`)
    const logs = []
    await startSimulatorProgram({ page, log: line => logs.push(line) })
    assert.equal(await page.getByTestId('control-cyclestart').getAttribute('data-presses'), '2')
    assert.match(logs.join('\n'), /first-tool prompt: T1 on line 4/)
    assert.equal(await page.getByTestId('control-state-chip').innerText(), 'Running')
  } finally { await browser.close() }
})
