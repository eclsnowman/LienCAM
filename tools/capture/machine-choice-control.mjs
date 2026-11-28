#!/usr/bin/env node
// 11-18: the "Choose a machine" card must never cover Control's motion controls. Real-app capture,
// 1680x979 DPR 1, of Control with an unbound Untitled project, in two profiles:
//   one   - the library holds one real machine (LienCNC V2), as the owner's profile at start
//   two   - the library holds two real machines and no default: the question stays open
// Needs this checkout's Vite running (npx vite --port 5199). Chromium from PW_CHROMIUM when set.
//   node tools/capture/machine-choice-control.mjs <out-prefix> [one|two]
import { chromium } from 'playwright'
const out = process.argv[2] || 'machine-choice'
const profile = process.argv[3] || 'one'
const base = process.env.BASE_URL || 'http://127.0.0.1:5199/'
const b = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined })
const p = await b.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
p.on('pageerror', e => console.log('page error:', e.message))
await p.goto(base, { waitUntil: 'domcontentloaded', timeout: 180000 })
await p.waitForFunction(() => window.__camStore, null, { timeout: 180000 })
await p.waitForTimeout(3000)
await p.evaluate(async (profile) => {
  const { createLienCncMachine } = await import('/src/lib/machine/liencncSeed.ts')
  const s = window.__camStore
  const m = createLienCncMachine()
  const extra = profile === 'two' ? [{ ...m, id: 'shop-router-2', name: 'Shop router 2' }] : []
  s.setState({
    appSettings: { ...s.getState().appSettings, defaultMachineId: null },
    machineLibrary: [...s.getState().machineLibrary.filter(x => x.id !== m.id), m, ...extra],
  })
}, profile)
await p.keyboard.press('Escape')
await p.waitForTimeout(500)
await p.getByTestId('ui2-tab-control').click()
await p.waitForTimeout(1500)
const facts = await p.evaluate(() => {
  const s = window.__camStore.getState()
  const box = sel => document.querySelector(sel)?.getBoundingClientRect().toJSON() ?? null
  return {
    choiceRequired: s.machineChoiceRequired,
    projectMachine: s.project.machine.name,
    card: box('[data-testid=machine-choice-card]'),
    console: [...document.querySelectorAll('.ui2-control *')].map(e => e.textContent).filter(t => /Project machine|machine at top right/.test(t ?? '')).slice(-1)[0] ?? null,
  }
})
console.log(JSON.stringify(facts))
await p.screenshot({ path: `${out}-${profile}-1680x979.png` })
await b.close()
