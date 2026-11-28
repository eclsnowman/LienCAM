// P11-17: Owner 11-26 9:36 AM Central, card Q-P11-16-WHICH-PC-RUNS-THE-125-SCR-1795707191902,
// "Skip the 125% check for now": "We don't need to scale it in the computer. I'm talking about
// scaling things in the software itself." The release matrix carries the app's own Interface
// scale at the low supported windows; the OS-125% path is gone and its option is refused.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { seedRoutes, matrix } from './ui-quality/catalog.mjs'
import { releaseGaps, cellId, hash } from './ui-quality/report.mjs'
import { main } from './ui-quality.mjs'

test('release needs app Interface scale cells at the low windows and never the OS display setting', async () => {
  const controller = seedRoutes().find(e => e.id === 'machine-controller')
  const cells = matrix(controller)
  assert(cells.every(c => !('osScale' in c)))
  assert.deepEqual(cells.filter(c => c.uiScale !== 'auto').map(cellId).sort(), [
    '1680x1050-dark-en-shaded-edges-scale-125', '1680x1050-dark-en-shaded-edges-scale-150',
    '1680x979-dark-en-shaded-edges-scale-125', '1680x979-dark-en-shaded-edges-scale-150'])

  mkdirSync('.test-scratch', { recursive: true })
  const out = mkdtempSync(path.resolve('.test-scratch/ui-quality-scale-'))
  try {
    // Every Auto cell captured, with the measured scale it was taken at; the scale cells are absent.
    const inventory = { entries: [{ id: 'controller', viewport: false }] }
    const captures = cells.filter(c => c.uiScale === 'auto').map(c => {
      const id = cellId(c)
      writeFileSync(path.join(out, `${id}.json`), JSON.stringify({ theme: c.theme, language: c.language, uiScale: { choice: 'auto', applied: '1' } }))
      return { entry: 'controller', cell: id, buttons: [], picture: { path: `${id}.png`, sha256: '' }, computed: { path: `${id}.json`, sha256: hash(JSON.stringify({ theme: c.theme, language: c.language, uiScale: { choice: 'auto', applied: '1' } })) } }
    })
    const report = { mode: 'full', source: { commit: 'a'.repeat(40) }, gaps: [], status: 'CAPTURED', builder: 'b', runId: 'r', inventoryHash: hash(JSON.stringify(inventory)), captures }
    const gaps = releaseGaps(report, out, 'a'.repeat(40), inventory, null, null, null)
    assert.deepEqual(gaps.filter(g => g.startsWith('missing controller/')).sort(), [
      'missing controller/1680x1050-dark-en-shaded-edges-scale-125', 'missing controller/1680x1050-dark-en-shaded-edges-scale-150',
      'missing controller/1680x979-dark-en-shaded-edges-scale-125', 'missing controller/1680x979-dark-en-shaded-edges-scale-150'])
    assert(!gaps.some(g => g.startsWith('measured interface scale differs')))
    // A scale cell taken while the app still sat on Auto is refused.
    const wrong = { ...captures[0], cell: '1680x979-dark-en-shaded-edges-scale-150' }
    assert(releaseGaps({ ...report, captures: [wrong] }, out, 'a'.repeat(40), inventory, null, null, null)
      .includes('measured interface scale differs controller/1680x979-dark-en-shaded-edges-scale-150'))
  } finally { assert(out.startsWith(path.resolve('.test-scratch') + path.sep)); rmSync(out, { recursive: true, force: true }) }

  await assert.rejects(main(['run', '--os-scale', '125']), /--os-scale is retired/)
})
