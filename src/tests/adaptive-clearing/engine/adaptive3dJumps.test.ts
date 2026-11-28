import { fixturePath } from '../../../../tools/lib/evidence-paths.mjs'
// Owner 2026-11-10 MC note 1794304226724; C10a: improve motion quality, not byte identity.
// Exact requests observed during production Open / Generate of Full Suite Setup 5.
import { afterEach, beforeAll, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { ensureEngineClipperReady } from '../../../lib/cam/adaptiveClearing2d/engine/clipperEngine'
import { processFeature, setRepositionChoiceTrace, type ProcessParams, type Feature, type RepositionChoiceTrace } from '../../../lib/cam/adaptiveClearing2d/engine/processFeature'

const layers = JSON.parse(gunzipSync(readFileSync(fixturePath('src/tests/fixtures/adaptive3d-jumps/production-requests.json.gz'))).toString()) as { z: number; wcsZ: number; feature: Feature; params: ProcessParams }[]
beforeAll(ensureEngineClipperReady)
afterEach(() => setRepositionChoiceTrace(null))
for (const layer of layers) it(`completes the dome wall in forward flow at WCS Z ${layer.wcsZ.toFixed(2)}`, () => {
  const choices: RepositionChoiceTrace[] = []
  setRepositionChoiceTrace(t => choices.push(t))
  const result = processFeature(layer.feature, structuredClone(layer.params))
  expect(result.stats.aborted).toBeUndefined()
  expect(result.stats.residualArea).toBeLessThan(0.1)
  // Skipping this available wall ride leaves mandatory cleanup behind. A locally
  // faster return must pay for that later cutting before it can displace the ride.
  if (layer.wcsZ > -10) {
    expect(choices.filter(t => t.chosen === 'routed-clear-landing')).toHaveLength(0)
    expect(result.passes.filter(p => p.type === 'loopback')).toHaveLength(0)
  }
  expect(result.cutRegion).toHaveLength(2)
}, 60_000)
