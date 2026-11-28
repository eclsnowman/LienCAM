// Capture-only preload: select the imported profile in each fresh browser page.
// Used unchanged with workspaces.mjs shoot on main and the merged branch.
import { createRequire } from 'node:module'
const require = createRequire(process.cwd() + '/package.json')
const { chromium } = require('playwright')
const launch = chromium.launch.bind(chromium)
chromium.launch = async (...args) => {
  const browser = await launch(...args)
  const newPage = browser.newPage.bind(browser)
  browser.newPage = async (...pageArgs) => {
    const page = await newPage(...pageArgs)
    const goto = page.goto.bind(page)
    page.goto = async (...gotoArgs) => {
      const response = await goto(...gotoArgs)
      await page.waitForFunction(() => Boolean(window.__camStore), null, { timeout: 180000 })
      await page.evaluate(async () => {
        const { createLienCncMachine } = await import('/src/lib/machine/liencncSeed.ts')
        const machine = createLienCncMachine()
        const st = window.__camStore.getState()
        if (!st.machineLibrary.some(entry => entry.id === machine.id)) st.addMachineToLibrary(machine)
        st.setProjectMachine(machine)
        st.setControlSessionMachine(machine)
        st.setMachineChoiceRequired(false)
      })
      return response
    }
    const screenshot = page.screenshot.bind(page)
    page.screenshot = async (...shotArgs) => {
      if (page.url().startsWith('http://127.0.0.1:5231')) {
        const facts = await page.evaluate(async () => {
          const { controlMachine } = await import('/src/store/index.ts')
          const st = window.__camStore.getState()
          return { projectMachine: st.project.machine?.name, controlMachine: controlMachine(st)?.name, dpr: devicePixelRatio, width: innerWidth, height: innerHeight }
        })
        if (facts.projectMachine !== 'LienCNC V2' || facts.controlMachine !== 'LienCNC V2' || facts.dpr !== 1 || facts.width !== 1680 || facts.height !== 979) throw new Error(JSON.stringify(facts))
        console.log('CAPTURE_MACHINE ' + JSON.stringify(facts))
      }
      return screenshot(...shotArgs)
    }
    return page
  }
  return browser
}
