import { runEvidencePath } from '../lib/evidence-paths.mjs'
import { chromium } from 'playwright'
import { readFileSync, mkdirSync, writeFileSync, rmSync, globSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

const phase = process.argv[2] ?? 'after'
const appUrl = process.env.BED_CAPTURE_URL ?? 'http://127.0.0.1:5193'
const out = runEvidencePath(resolve('.test-scratch/src/tests/evidence/bed-workspace'))
mkdirSync(runEvidencePath(out), { recursive: true })
const browser = await chromium.launch({ headless: false })
const facts = []
try {
  for (const width of [1920, 3840]) {
    const page = await browser.newPage({ viewport: { width, height: width === 1920 ? 1080 : 2160 } })
    page.on('pageerror', e => console.log('PAGE ERROR', e.message))
    await page.goto(`${appUrl}/?ui=2`)
    await page.waitForFunction(() => !!window.__camStore)
    // Use the shipped example and shipped machine constructors through the app's
    // actual store. All bed creation and workspace navigation below use the UI.
    const example = readFileSync('examples/03-soft-jaws/soft-jaws.camproject', 'utf8')
    const machines = await page.evaluate(async json => {
      const { createLienCncMachine } = await import('/src/lib/machine/liencncSeed.ts')
      const { EXAMPLE_MACHINES, createExampleMachine } = await import('/src/lib/machine/exampleMachines.ts')
      const first = createLienCncMachine()
      const second = createExampleMachine(EXAMPLE_MACHINES.find(m => m.specs.controller === 'linuxcnc'))
      second.name = 'LinuxCNC Test'
      const s = window.__camStore.getState()
      s.addMachineToLibrary(first); s.addMachineToLibrary(second)
      await s.loadProjectFromFile(json)
      window.__camStore.getState().setProjectMachine(first)
      window.__camStore.setState({ machineChoiceRequired: false })
      return [first, second].map(m => ({ id: m.id, name: m.name, travel: m.travel, controller: m.controller }))
    }, example)
    await page.getByTestId('ui2-tab-setup').click()
    await page.waitForTimeout(2200)
    const shot = async name => {
      const path = resolve(out, `${phase}-${width}-${name}.png`)
      rmSync(runEvidencePath(path), { force: true })
      await page.mouse.move(950, 900)
      await page.waitForTimeout(350)
      await page.screenshot({ path: runEvidencePath(path) })
    }
    const state = () => page.evaluate(() => {
      const s = window.__camStore.getState()
      const vp = window.__cncViewport
      const positions = vp?.machineTravelBorderGroup?.children[0]?.geometry?.getAttribute('position')?.array
      const xs = [], ys = []
      if (positions) for (let i = 0; i < positions.length; i += 3) { xs.push(positions[i]); ys.push(positions[i + 1]) }
      return { activeBedId: s.project.activeBedId, machine: s.project.machine.id,
        setups: s.project.setups.map(x => x.id), parts: s.project.geometry.map(x => x.id),
        drawnTable: positions ? { width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) } : null,
        drawnPartIds: [...(vp?.partGroups?.keys() ?? [])],
        beds: s.project.beds?.map(x => ({ id: x.id, setups: x.setupIds })) }
    })
    const first = await state()
    if (phase === 'after') {
      const modelId = await page.evaluate(() => window.__camStore.getState().project.modelItems?.[0]?.id)
      assert(modelId, 'shipped example has a model document')
      await page.getByTestId('ui2-tab-design').click()
      await page.locator(`[data-testid^="design-home-part-"][data-testid$="-${modelId}"]`).first().click()
      await page.waitForFunction(() => window.__camStore.getState().workspace === 'part')
      await page.waitForTimeout(3000)
      await page.getByTestId('ui2-tab-setup').click()
      await page.waitForTimeout(1000)
    }
    await shot('01-bed1')
    await page.getByRole('button', { name: 'New bed', exact: true }).first().click()
    await page.getByTestId(`new-bed-machine-${machines[1].id}`).click()
    await page.waitForTimeout(2200)
    const second = await state()
    await shot('02-added-bed2')
    if (phase === 'before') {
      // On the old app an empty bed row cannot activate its workspace. Capture
      // that attempted switch through the UI, including Toolpath and Control.
      await page.getByTestId('browser-row-bed:bed-2').click()
      for (const tab of ['toolpath', 'control']) {
        await page.getByTestId(`ui2-tab-${tab}`).click()
        await page.waitForTimeout(1700)
        assert.equal((await state()).machine, machines[0].id)
        await shot(`05-bed2-${tab}`)
      }
      await page.getByTestId('ui2-tab-setup').click()
      await page.getByTestId('browser-row-bed:bed-1').click()
      await page.waitForTimeout(1700)
      await shot('03-back-bed1')
      for (const tab of ['toolpath', 'control']) {
        await page.getByTestId(`ui2-tab-${tab}`).click()
        await page.waitForTimeout(1700)
        await shot(`04-bed1-${tab}`)
      }
    }
    if (phase === 'after') {
      assert.equal(second.machine, machines[1].id)
      assert.equal(second.parts.length, 0)
      assert.equal(second.setups.length, 0)
      assert.equal(second.drawnTable.width, machines[1].travel.x)
      assert.equal(second.drawnTable.height, machines[1].travel.y)
      assert.deepEqual(second.drawnPartIds, [])
      assert.equal(await page.getByTestId('ui2-part-opening').count(), 0)
      // Save while the populated bed is inactive, reopen, then recover its real
      // model documents and binary assets before checking the scene again.
      const downloading = page.waitForEvent('download')
      await page.getByTestId('ui2-save').click()
      const saved = readFileSync(await (await downloading).path(), 'utf8')
      assert(saved, 'portable Save while Bed 2 is active')
      await page.evaluate(async text => { await window.__camStore.getState().loadProjectFromFile(text) }, saved)
      await page.waitForTimeout(1500)
      assert.deepEqual(await state(), second)
      await page.getByTestId('bed-workspace-bed-1').click()
      await page.waitForTimeout(2000)
      const back = await state()
      assert.deepEqual(back.parts, first.parts)
      assert.deepEqual(back.setups, first.setups)
      assert.equal(back.machine, machines[0].id)
      await shot('03-back-bed1')
      for (const bed of ['Bed 1', 'Bed 2']) {
        await page.getByTestId(`bed-workspace-bed-${bed === 'Bed 1' ? '1' : '2'}`).click()
        for (const tab of ['toolpath', 'control']) {
          await page.getByTestId(`ui2-tab-${tab}`).click()
          await page.waitForTimeout(1700)
          await shot(`${bed === 'Bed 1' ? '04' : '05'}-${bed.replace(' ', '').toLowerCase()}-${tab}`)
        }
      }
      await page.reload()
      await page.waitForFunction(() => !!window.__camStore && window.__camStore.getState().project.activeBedId === 'bed-2')
      await page.getByTestId('bed-workspace-bed-1').click()
      await page.waitForTimeout(1600)
      assert.deepEqual((await state()).parts, first.parts, 'browser recovery keeps inactive model placements')
      if (width === 1920) {
        const examples = []
        for (const file of globSync('examples/**/*.camproject')) {
          const text = readFileSync(file, 'utf8'), expected = JSON.parse(text)
          await page.evaluate(async json => window.__camStore.getState().loadProjectFromFile(json), text)
          const identity = await page.evaluate(() => {
            const s = window.__camStore.getState()
            return { id: s.project.id, opening: s.projectOpen !== null }
          })
          assert.equal(identity.id, expected.id, `open ${file}`)
          assert.equal(identity.opening, false, `finished ${file}`)
          examples.push(file)
        }
        writeFileSync(runEvidencePath(resolve(out, 'examples-opened.json')), JSON.stringify(examples, null, 2))
      }
    }
    facts.push({ width, machines, first, second })
    await page.close()
  }
} finally { await browser.close() }
writeFileSync(runEvidencePath(resolve(out, `${phase}-readback.json`)), JSON.stringify(facts, null, 2))
