import { fixturePath, runEvidencePath } from '../lib/evidence-paths.mjs'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

// A comparison sheet composed from the production-entry captures, not a second app render.
const dir = resolve('.test-scratch/src/tests/evidence/props-folder')
const before = JSON.parse(readFileSync(fixturePath(`${dir}/before.json`), 'utf8'))
const after = JSON.parse(readFileSync(fixturePath(`${dir}/after.json`), 'utf8'))
assert.ok(!before.failure && !after.failure)
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
const sheets = []
for (const item of ['folder', 'sketch', 'holding', 'operations']) {
  const panes = ['before', 'after'].map(phase => {
    const record = phase === 'before' ? before : after
    const facts = record.value.find(f => f.item === item)
    assert.equal(facts.width, 1680); assert.equal(facts.height, 979); assert.equal(facts.dpr, 1); assert.equal(facts.dark, true)
    const rect = facts.panelRect ?? { x: 1356, y: 144, width: 316, height: 66 }
    const src = `data:image/png;base64,${readFileSync(fixturePath(`${dir}/${item}-${phase}.png`)).toString('base64')}`
    return `<section><h2>${phase.toUpperCase()}</h2><div class="app"><img src="${src}"><div class="outline" style="left:${rect.x / 2}px;top:${rect.y / 2}px;width:${rect.width / 2}px;height:${rect.height / 2}px"></div></div>
      <h3>Properties detail (upper portion)</h3><div class="detail" style="width:${rect.width}px;height:${Math.min(rect.height, 388)}px"><img src="${src}" style="left:-${rect.x}px;top:-${rect.y}px"></div></section>`
  })
  await page.setContent(`<style>*{box-sizing:border-box}body{margin:0;background:#10151c;color:#ddd;font:14px system-ui}h1{height:36px;margin:0;padding:7px 16px;font-size:16px}main{display:flex}section{width:840px}h2{height:24px;margin:0;padding:3px 16px;font-size:13px;color:#8ebffd}.app{position:relative;width:840px;height:489.5px}.app>img{width:840px;height:489.5px}.outline{position:absolute;border:2px solid #ffcf66;pointer-events:none}h3{font-size:12px;font-weight:400;margin:12px 0 8px;text-align:center;color:#aab7c5}.detail{position:relative;margin:auto;overflow:hidden;outline:2px solid #ffcf66}.detail img{position:absolute;width:1680px;height:979px;max-width:none}footer{position:fixed;bottom:6px;left:16px;font:12px monospace;color:#aab7c5}</style><h1>${item} - Properties comparison</h1><main>${panes.join('')}</main><footer>1680/979/1 | dark | source captures: 1680/979/1 | panel outlined in yellow</footer>`)
  await page.evaluate(async () => { await Promise.all([...document.images].map(i => i.decode())) })
  assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio]), [1680, 979, 1])
  const name = `${item}-comparison.png`
  await page.screenshot({ path: runEvidencePath(`${dir}/${name}`) })
  sheets.push({ name, sources: [`${item}-before.png`, `${item}-after.png`], width: 1680, height: 979, dpr: 1 })
}
await browser.close()
writeFileSync(runEvidencePath(`${dir}/comparisons.json`), `${JSON.stringify(sheets, null, 2)}\n`)
