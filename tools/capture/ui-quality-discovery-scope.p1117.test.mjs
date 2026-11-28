import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { matrix, SOURCE_PATHS } from './ui-quality/catalog.mjs'
import { cellId, hash, json } from './ui-quality/report.mjs'
import { CONTROL_SCOPE, describedControl, isBase } from './ui-quality/controls.mjs'
import { stateKey, targetContent } from './ui-quality/edges.mjs'
import { plannedCells, resumeReport, cellComplete, importDiscovery, releaseCoverage } from './ui-quality/resume.mjs'

const { releaseGaps } = await import(process.env.P11_17_GATE_MODULE || './ui-quality/report.mjs')

// Ruling #2460/7199553227: every reached state retains the base matrix;
// control activation belongs to discovery, with presence in every base cell.
test('complete discovery plus two retained nights clears release without per-cell button clicks, while incomplete or incompatible evidence refuses', async () => {
  mkdirSync('.test-scratch', { recursive: true })
  const out = mkdtempSync(path.resolve('.test-scratch/ui-quality-discovery-scope-'))
  try {
    const element = { selector: '[data-testid="help"]', tag: 'BUTTON', control: true, disabled: false, selected: null, text: 'Help' }
    const control = describedControl(element)
    const factsFor = (entry, cell, target = false) => ({
      theme: cell.theme, language: cell.language, uiScale: { choice: String(cell.uiScale), applied: String(cell.uiScale === 'auto' ? 1 : cell.uiScale) },
      runtimeErrors: [], blockingOverlays: [], surfaces: [], pages: [[target ? 'help-target' : entry.id, null]], elements: [element] })
    const entries = ['one', 'two'].map(id => ({ id, viewport: false, scenario: 'empty', steps: [], controls: [control] }))
    for (const entry of entries) { const facts = factsFor(entry, matrix(entry, 'spot')[0]); entry.source = hash(stateKey(facts) + targetContent(facts)) }
    const targetFacts = factsFor(entries[0], matrix(entries[0], 'spot')[0], true)
    const target = hash(stateKey(targetFacts)), content = targetContent(targetFacts)
    const inventory = { controlScope: CONTROL_SCOPE, discoveryComplete: true, review: 'independent-inventory-review', entries,
      sharedControls: [{ control: control.id, entries: ['one', 'two'], review: 'independent-equivalence-review' }],
      edges: [{ id: 'help', control: control.id, target, content, contexts: entries.map(e => ({ entry: e.id, source: e.source })) }] }
    const source = { commit: 'a'.repeat(40), sourceHash: 'source-content', workingTreeDirty: false, workingTreeScope: SOURCE_PATHS }
    const report = { controlScope: CONTROL_SCOPE, release: true, mode: 'full', source, instrumentation: { run: 'same-tooling' },
      inventoryHash: hash(JSON.stringify(inventory)), status: 'PAUSED', builder: 'builder', runId: 'combined', gaps: [],
      entries, census: { controls: [] }, plannedCells: plannedCells(inventory), captures: [], pageChecks: [], sourceChecks: [],
      discovery: { inventoryHash: hash(JSON.stringify(inventory)), controlChecks: [] } }
    const pngs = new Map()
    for (const c of matrix(entries[0])) {
      const key = `${c.width}x${c.height}`
      if (!pngs.has(key)) pngs.set(key, await sharp({ create: { width: c.width, height: c.height, channels: 3, background: '#eeeeee' } }).png().toBuffer())
    }
    const add = (entry, cell, phase, target = false) => {
      const id = `${phase || 'base'}-${target ? 'target-' : ''}${entry.id}-${cellId(cell)}`
      const picture = pngs.get(`${cell.width}x${cell.height}`)
      const facts = factsFor(entry, cell, target)
      json(path.join(out, `${id}.json`), facts); writeFileSync(path.join(out, `${id}.png`), picture)
      const capture = { entry: entry.id, cell: cellId(cell), ...(phase ? { phase } : {}), ...(target ? { button: '1' } : {}),
        picture: { path: `${id}.png`, sha256: hash(picture) }, computed: { path: `${id}.json`, sha256: hash(readFileSync(path.join(out, `${id}.json`))) },
        findings: [], controlChecks: [{ control: control.id, status: 'matched' }] }
      // No buttons array on any base capture: this must fail the old gate.
      report.captures.push(capture)
      return capture
    }
    const owner = matrix(entries[0], 'spot')[0]
    for (const entry of entries) add(entry, owner, 'discovery')
    let proof = add(entries[0], owner, 'discovery', true)
    report.discovery.controlChecks = entries.map((e, i) => ({ entry: e.id, source: e.source, cell: cellId(owner),
      control: control.id, state: control.state, status: i ? 'shared' : 'captured', ...(i ? { sharedEntry: 'one' } : {}), picture: proof.picture.path, target, content, edge: 'help' }))
    json(path.join(out, 'report.json'), { ...report, discover: true, inventoryHash: hash(JSON.stringify({ ...inventory, review: null })), status: 'CAPTURED',
      controlChecks: report.discovery.controlChecks })
    report.captures = []
    importDiscovery(report, inventory, out, out)
    proof = report.captures.find(c => c.button)
    assert(proof.picture.path.startsWith('discovery/'))
    const audit = () => ({ reviewer: 'independent-auditor', pictures: report.captures.map((_, i) => `${i + 1}.png`), findings: [],
      receipts: report.captures.map((c, i) => ({ picture: `${i + 1}.png`, sha256: c.picture.sha256, computedSha256: c.computed.sha256 })) })
    const style = { runId: report.runId, review: 'independent-style-review', materialChanges: false, status: 'no-material-changes', evidence: 'no appearance proposal' }
    const gaps = () => releaseGaps(report, out, source.commit, inventory, audit(), [], style)
    const cells = inventory.entries.flatMap(e => matrix(e).map(c => [e, c]))
    // First night: actual files and successful cells remain in the checkpoint.
    for (const [e, c] of cells.slice(0, 36)) { add(e, c); report.pageChecks.push({ entry: e.id, cell: cellId(c), status: 'matched' }) }
    releaseCoverage(report, inventory)
    json(path.join(out, 'report.json'), report)
    assert(gaps().some(g => g.startsWith('missing two/')))
    const firstHash = report.captures.find(isBase).picture.sha256
    const resumed = resumeReport(report, inventory, out)
    assert.equal(resumed.captures.find(isBase).picture.sha256, firstHash)
    assert(cellComplete(resumed, entries[0], owner))
    assert.throws(() => resumeReport({ ...report, source: { ...source, commit: 'b'.repeat(40) } }, inventory, out), /incompatible/)
    assert.throws(() => resumeReport({ ...report, inventoryHash: 'changed' }, inventory, out), /incompatible/)
    assert.throws(() => resumeReport({ ...report, instrumentation: { run: 'changed' } }, inventory, out), /incompatible/)
    for (const [e, c] of cells.slice(36)) { add(e, c); report.pageChecks.push({ entry: e.id, cell: cellId(c), status: 'matched' }) }
    report.status = 'CAPTURED'
    assert.equal(releaseCoverage(report, inventory), 0)
    assert.deepEqual(gaps(), [])
    const base = report.captures.find(isBase)
    base.controlChecks[0].status = 'missing'
    assert(gaps().some(g => /presence\/reachability owed/.test(g)))
    base.controlChecks[0].status = 'matched'
    report.discovery.controlChecks[1].state = 'changed'
    assert(gaps().some(g => /discovery control completion owed/.test(g)))
    report.discovery.controlChecks[1].state = control.state
    report.discovery.controlChecks[0].events = [{ type: 'filechooser' }]
    assert(gaps().some(g => /native surface outcome owed/.test(g)))
    report.discovery.controlChecks[0].events = []
    const originalFacts = readFileSync(path.join(out, base.computed.path), 'utf8')
    const facts = JSON.parse(originalFacts); facts.runtimeErrors = ['window error']
    json(path.join(out, base.computed.path), facts); base.computed.sha256 = hash(readFileSync(path.join(out, base.computed.path)))
    assert(gaps().some(g => /runtime\/overlay error/.test(g)))
    writeFileSync(path.join(out, base.computed.path), originalFacts); base.computed.sha256 = hash(originalFacts)
    writeFileSync(path.join(out, proof.picture.path), 'missing actual picture')
    assert(gaps().some(g => /artifact/.test(g)))
    assert.throws(() => resumeReport(report, inventory, out), /artifact/)
    assert.throws(() => importDiscovery(report, inventory, out, path.join(out, 'combined')), /inventory differs/)
  } finally { rmSync(out, { recursive: true, force: true }) }
})
