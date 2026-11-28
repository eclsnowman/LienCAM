// Fix round (Fable NOT YET on 4bac10f0): the optional final quarter must not
// make a plain Pocket slow to Generate. Main Generates this fixture in ~0.3 s;
// the bound leaves wide margin for a loaded box and still fails at 18.8 s.
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import type { ToolpathMove } from '../../types'
import type { WorkerRequestMsg } from '../../lib/cam/types'

type Reply = { type: string; moves?: ToolpathMove[]; error?: string; message?: string }
let run: (request: WorkerRequestMsg) => Promise<Reply>
beforeAll(async () => {
  let deliver: (reply: Reply) => void
  const scope = {
    onmessage: null as null | ((event: { data: WorkerRequestMsg }) => unknown),
    postMessage(reply: Reply) {
      if (reply.type === 'TOOLPATH_COMPLETE' || reply.type === 'TOOLPATH_ERROR') deliver(reply)
    },
  }
  vi.stubGlobal('self', scope)
  await import('../../lib/cam/toolpathWorker')
  run = request => new Promise(resolve => {
    deliver = resolve
    void scope.onmessage!({ data: request })
  })
})
afterAll(() => vi.unstubAllGlobals())

it('inside-plunge Pocket Generates within 5 s with its certified quarter', async () => {
  const fixture = JSON.parse(readFileSync('src/tests/fixtures/P5-6/inside-plunge-main.json', 'utf8')) as { request: WorkerRequestMsg }
  await run(fixture.request) // warm module/JIT cost, not the proof
  const start = performance.now()
  const reply = await run(fixture.request)
  const elapsed = performance.now() - start
  console.log('GENERATE_MS', elapsed)
  expect(reply.type, reply.error ?? reply.message).toBe('TOOLPATH_COMPLETE')
  expect(['arc_cw', 'arc_ccw']).toContain(reply.moves!.at(-3)!.type)
  expect(elapsed).toBeLessThan(5000)
}, 120_000)
