import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'
import { buildChamferToolpath } from '../../lib/cam/chamfer2d'
import { buildContourToolpath } from '../../lib/cam/contour2d'
import { ensureClipperReady } from '../../lib/cam/face2d/clipperOffset'
import type { ChamferWorkerPayload, ContourWorkerPayload } from '../../lib/cam/types'
// Entry-only control: isolate the newly migrated travel adapter. Production
// linking, full-tool replay and exact cutting starts run in linkContractContour.
vi.mock('../../lib/cam/profileLinking', () => typedMock<typeof import('../../lib/cam/profileLinking')>({ proveProfileLinks: moves => moves }))
// Ruling 7153615810 / 6c4f17c7274: renew only the two final native-quarter
// fixtures; proof retains their entire cut/link prefixes and the other two hashes.
const out = 'src/tests/fixtures/linking-group/auto-moves.json'
const names = ['chamfer-after', 'contour-after', 'contour-plunge-after', 'workholding']
const hash = (moves: unknown) => createHash('sha256').update(JSON.stringify(moves)).digest('hex')
const read = (name: string) => JSON.parse(readFileSync(fixturePath(`src/tests/fixtures/entry-exit-shared/round2-${name}.json`), 'utf8')).request.payload
const build = (name: string, p: ChamferWorkerPayload | ContourWorkerPayload, notes: string[] = []) => (name.startsWith('contour') || name === 'workholding')
  ? buildContourToolpath(p as ContourWorkerPayload, undefined, n => notes.push(n))
  : buildChamferToolpath(p as ChamferWorkerPayload, undefined, n => notes.push(n))
describe('Linking group production Generate payloads', () => {
 const measured: Record<string, { sha256: string; count: number }> = {}
 // Let the reporter acknowledge each case before a synchronous production build.
 beforeEach(async () => { await new Promise<void>(resolve => setTimeout(resolve, 0)) })
 it.each(names)('%s keeps Auto moves byte-identical to the pre-change production fixture', { timeout: 600000 }, async name => {
  await ensureClipperReady()
  const moves = build(name, read(name))
  measured[name] = { sha256: hash(moves), count: moves.length }
  if (process.env.RECORD_LINKING_BASELINE && Object.keys(measured).length === names.length)
   writeFileSync(out, JSON.stringify(measured, null, 2)+'\n')
  expect(measured[name]).toEqual(JSON.parse(readFileSync(fixturePath(out), 'utf8'))[name])
  // Explicit null (the card's Auto) must equal an absent size. Proved once per builder
  // and entry type: chamfer/plunge, contour/ramp, contour/plunge. workholding is
  // contour/plunge again and its rebuild alone cost ~50 s (holder clear-space columns).
  if (name === 'workholding') return
  const p=read(name); p.linking.leadInOutSizeMm=null
  expect(hash(build(name,p))).toBe(measured[name].sha256)
 })
})
