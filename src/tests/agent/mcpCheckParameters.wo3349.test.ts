// WO-3349: model.check_parameters -- try values, report what the model looked like while
// it held them, and put it back (SolidCraft round-4 item 6, ROUND-4.md:185-188).
//
// Real ModelSession, real ParameterTable, real CommandHistory and RegenScheduler, real
// registry. The kernel op is the usual "ok" stub, and the volume is the kernel's own
// measure('volume') of the handles the page lends the session (setLiveBodySource) --
// derived from the parameter under test, so a trial really does change the volume the
// measurement reports, at the moment the measurement is taken.
//
// The trial is one history step (one rebuild) and one Undo takes it back; the recovery
// is checked against a sha256 of the document + the Parameters table, so "before equals
// after" is a hash, not an opinion.

import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ElementMap, FeatureDag, createModelSession, type ModelSession } from '../../doc'
import { LEGACY_MODEL_ITEM_ID, registerModelSession, resetDocumentHolder } from '../../doc/documentHolder'
import { seedGenesisNodes } from '../../components/model3d/workbench/basePlanes'
import { modelCommands } from '../../lib/agent/commands'
import { modelSnapshot } from '../../lib/agent/model/checkParameters'
import { setBodyFacts } from '../../lib/agent/model/summary'
import type { ModelBodyKernel } from '../../lib/geometry/partFeatureBinding'
import type { BodyHandle } from '../../geom/geom-service'
import type { ModelCommandResult, ModelCommandSuccess } from '../../lib/agent/registry'

const require = createRequire(import.meta.url)
const { createMcpServer } = require('../../../electron/mcp/server.cjs') as {
  createMcpServer: (options: unknown) => { start: () => Promise<unknown>; stop: () => Promise<unknown>; state: () => { port: number | null }; endpointPath: string }
}

function openModel(): ModelSession {
  const dag = new FeatureDag()
  seedGenesisNodes(dag)
  const session = createModelSession({
    modelItemId: LEGACY_MODEL_ITEM_ID,
    dag,
    map: new ElementMap(),
    kernelOp: async () => ({ ok: true, diagnostics: [] }),
  })
  registerModelSession(session)
  return session
}

/** The page end of a volume measurement: the session is lent the kernel and the handles
 *  the page holds (ModelSession.setLiveBodySource, WO-3202), and measure('volume')
 *  answers for the model AS IT STANDS at the call, which is what the real kernel does. */
function installKernel(session: ModelSession, volumeOf: (bodyId: string) => number): void {
  const handles = new Map<string, BodyHandle>()
  const bodyOf = new Map<number, string>()
  let next = 1
  const kernel = {
    measure: async (handle: BodyHandle) => ({ kind: 'volume' as const, value: volumeOf(bodyOf.get(handle) ?? '') }),
  }
  session.setLiveBodySource({
    handleOf: (bodyId) => {
      const existing = handles.get(bodyId)
      if (existing !== undefined) return existing
      const handle = next++ as BodyHandle
      handles.set(bodyId, handle)
      bodyOf.set(handle, bodyId)
      return handle
    },
    kernel: () => kernel as unknown as ModelBodyKernel,
  })
}

/** One body whose measured volume follows parameter `w`, as the kernel measures it. */
async function modelWithBody(session: ModelSession): Promise<void> {
  session.dag.insertNode({
    id: 'sketch3d:SK1',
    kind: 'sketch',
    consumes: ['datum:XY'],
    payload: { name: 'Sketch on XY', planeNodeId: 'datum:XY', sketch: {}, regions: [{ sketchId: 'SK1', loops: [] }] },
  })
  const extruded = await modelCommands.run('model.extrude', { sketchId: 'sketch3d:SK1', distance: 10 })
  if (!extruded.ok) throw new Error(`fixture extrude failed: ${extruded.message}`)
  installKernel(session, () => session.params.valueOf('w') ?? 0)
}

afterEach(() => resetDocumentHolder())

function ok(result: ModelCommandResult): ModelCommandSuccess<any> {
  if (!result.ok) throw new Error(`expected success, got ${result.code}: ${result.message}`)
  return result
}

function hashOf(session: ModelSession): string {
  return createHash('sha256').update(modelSnapshot(session)).digest('hex')
}

const check = (args: unknown, options = {}): Promise<ModelCommandResult> =>
  modelCommands.run('model.check_parameters', args as Record<string, unknown>, options)

describe('WO-3349 check_parameters T1: what it refuses, before it changes anything', () => {
  it('a missing or empty set, and a value the Parameters table refuses, change nothing', async () => {
    const session = openModel()
    ok(await modelCommands.run('model.parameter.set', { name: 'w', expression: '40' }))
    await modelWithBody(session)
    const before = hashOf(session)
    const depth = session.history.size()

    expect(await check({})).toMatchObject({ ok: false, code: 'invalid-arguments', path: '$.set' })
    expect(await check({ set: [] })).toMatchObject({ ok: false, code: 'invalid-arguments', path: '$.set' })
    expect(await check({ set: [{ name: 'w' }] })).toMatchObject({ ok: false, code: 'invalid-arguments', path: '$.set[0].expression' })
    expect(await check({ set: [{ name: 'w', expression: '40' }], report: ['nope'] })).toMatchObject({ ok: false, code: 'invalid-arguments', path: '$.report[0]' })
    // The table's own words, for a value it would refuse (a cycle).
    const cyc = await check({ set: [{ name: 'a', expression: '1' }, { name: 'b', expression: 'b + 1' }] })
    expect(cyc).toMatchObject({ ok: false, code: 'refused', path: '$.set[1]' })
    if (cyc.ok) throw new Error('unreachable')
    expect(cyc.message).toContain('PARAM_SELF_REFERENCE')
    // A probe has nothing to expect: it puts the model back by design.
    expect(await check({ set: [{ name: 'w', expression: '41' }], expect: { bodies: 1 } }))
      .toMatchObject({ ok: false, code: 'invalid-arguments', path: '$.expect' })

    expect(hashOf(session)).toBe(before)
    expect(session.history.size()).toBe(depth)
    expect(session.params.valueOf('w')).toBe(40)
  })
})

describe('WO-3349 check_parameters T2: the report, and the model exactly as it was', () => {
  it('one trial: measure and errors as asked, the model back to its hash, one Undo step taken back', async () => {
    const session = openModel()
    ok(await modelCommands.run('model.parameter.set', { name: 'w', expression: '40' }))
    await modelWithBody(session)
    const before = hashOf(session)
    const depth = session.history.size()
    const revisionBefore = session.revision()

    const result = ok(await check({ set: [{ name: 'w', expression: '80' }], report: ['measure', 'errors'] }))
    // While the trial stood: the page's measured volume followed the tried value.
    expect(result.value.measured).toEqual({
      volume_mm3: 80,
      parameters: [{ name: 'w', expression: '80', value: 80, status: 'ok' }],
      bodies: [{ id: 'F1', name: 'Extrude F1', volume: 80 }],
    })
    expect(result.value.errors).toEqual({ failed: [], diagnostics: [] })
    // ... and after it: nothing of the trial is left.
    expect(result.value.restored).toBe(true)
    expect(result.value.held).toEqual([])
    expect(result.value.report).toEqual(['measure', 'errors'])
    expect(result.value.set).toEqual([{ name: 'w', expression: '80' }])
    expect(hashOf(session)).toBe(before)
    expect(session.params.valueOf('w')).toBe(40)
    expect(session.history.size()).toBe(depth)
    // A probe is not a step: it reports none, and it moved the revision (it did rebuild).
    expect(result.step).toBeNull()
    expect(result.changed).toEqual({ created: [], edited: [], removed: [] })
    expect(result.revision).toBeGreaterThan(revisionBefore)
  })

  it('the trial is not left on the REDO side: Redo after a probe does nothing, and Undo takes the previous real edit', async () => {
    const session = openModel()
    ok(await modelCommands.run('model.parameter.set', { name: 'w', expression: '40' }))
    await modelWithBody(session)
    const lastRealEdit = session.history.lastAppliedCommand()?.label
    ok(await check({ set: [{ name: 'w', expression: '80' }] }))
    // A Redo would have re-applied the tried values if the probe left it on the redo side.
    const redone = ok(await modelCommands.run('model.redo'))
    expect(redone.value).toEqual({ redone: null })
    expect(session.params.valueOf('w')).toBe(40)
    // The Undo still takes the last REAL edit, label and all.
    const undone = ok(await modelCommands.run('model.undo'))
    expect(undone.value).toEqual({ undone: lastRealEdit })
    expect(session.params.valueOf('w')).toBe(40)
  })

  it('measure is the default report; cylinders is asked for and says the model does not publish them', async () => {
    const session = openModel()
    ok(await modelCommands.run('model.parameter.set', { name: 'w', expression: '40' }))
    await modelWithBody(session)
    const plain = ok(await check({ set: [{ name: 'w', expression: '41' }] }))
    expect(plain.value.report).toEqual(['measure'])
    expect(plain.value.measured.parameters[0]).toMatchObject({ name: 'w', value: 41 })
    expect(plain.value.errors).toBeNull()
    expect(plain.value.cylinders).toBeNull()
    const cylinders = ok(await check({ set: [{ name: 'w', expression: '41' }], report: ['cylinders'] }))
    expect(cylinders.value.cylinders).toMatchObject({ available: false })
    expect(cylinders.value.cylinders.reason).toContain('cylinder census')
    expect(cylinders.value.measured).toBeNull()
  })

  it('errors names what would not build while the trial stood', async () => {
    const session = openModel()
    ok(await modelCommands.run('model.parameter.set', { name: 'w', expression: '40' }))
    await modelWithBody(session)
    const result = ok(await check({ set: [{ name: 'w', expression: '1/0' }], report: ['errors'] }))
    expect(result.value.errors.failed).toContain('param:w')
    expect(result.value.errors.diagnostics.map((d: { code: string }) => d.code)).toContain('PARAM_DIVISION_BY_ZERO')
    expect(result.value.restored).toBe(true)
    expect(session.params.expressionOf('w')).toBe('40')
  })

  it('the trial is measured as it stands, not as the page still shows it', async () => {
    const session = openModel()
    ok(await modelCommands.run('model.parameter.set', { name: 'w', expression: '40' }))
    await modelWithBody(session)
    // The page's Bodies state while the probe runs: the PRE-trial volume. It is only
    // refreshed from the probe's notice, i.e. after the trial is already undone.
    setBodyFacts(session, () => ({ F1: { volume: 40 } }))
    const result = ok(await check({ set: [{ name: 'w', expression: '80' }], report: ['measure'] }))
    expect(result.value.measured.volume_mm3).toBe(80)
    expect(result.value.measured.bodies).toEqual([{ id: 'F1', name: 'Extrude F1', volume: 80 }])
    expect(result.value.restored).toBe(true)
  })

  it('a repeated requestId returns the first report: a probe never runs twice', async () => {
    const session = openModel()
    ok(await modelCommands.run('model.parameter.set', { name: 'w', expression: '40' }))
    await modelWithBody(session)
    const first = ok(await check({ set: [{ name: 'w', expression: '80' }] }, { requestId: 'probe-1' }))
    const again = await check({ set: [{ name: 'w', expression: '80' }] }, { requestId: 'probe-1' })
    expect(again).toBe(first)
  })
})

describe('WO-3349 check_parameters T3: a restore that fails says so loudly', () => {
  it('names the values the model still holds, keeps the report, and leaves Undo usable', async () => {
    const session = openModel()
    ok(await modelCommands.run('model.parameter.set', { name: 'w', expression: '40' }))
    await modelWithBody(session)
    const lastRealEdit = session.history.lastAppliedCommand()?.label
    // The one control in this file: the Undo the probe relies on fails.
    const realUndo = session.undo.bind(session)
    ;(session as unknown as { undo: () => Promise<undefined> }).undo = async () => undefined
    const result = await check({ set: [{ name: 'w', expression: '80' }] })
    ;(session as unknown as { undo: typeof realUndo }).undo = realUndo
    expect(result).toMatchObject({ ok: false, code: 'restore-failed' })
    if (result.ok) throw new Error('unreachable')
    // WO-3416, 3733f854339: recovery is two sentences; the first clause
    // joins the held values with a semicolon.
    expect(result.message).toContain('The trial could not be taken back;')
    expect(result.message).toContain('w = 80')
    const report = (result as unknown as ModelCommandSuccess<any>).value
    expect(report.restored).toBe(false)
    expect(report.held).toEqual([{ name: 'w', expression: '80', value: 80, status: 'ok' }])
    expect(report.measured.parameters[0]).toMatchObject({ name: 'w', value: 80 })
    // The stacks were put back, so the operator's Undo still takes the real edit.
    const undone = ok(await modelCommands.run('model.undo'))
    expect(undone.value).toEqual({ undone: lastRealEdit })
  })
})
describe('WO-3349 check_parameters T4: the tool an agent actually connects to offers it', () => {
  let dir: string
  let server: ReturnType<typeof createMcpServer>
  let port: number
  let token: string

  beforeEach(async () => {
    resetDocumentHolder()
    dir = mkdtempSync(path.join(os.tmpdir(), 'wo3349-check-'))
    server = createMcpServer({
      endpointDir: path.join(dir, 'mcp'),
      version: '9.9.9',
      // The page end of the WO-2995 channel: the real registry, exactly what the
      // renderer bridge calls once the request reaches the window.
      request: async (command: string, args?: unknown) => {
        if (command === 'list_commands') return { ok: true, command, value: modelCommands.list() }
        if (command === 'describe_command') {
          const id = (args as { id?: string } | undefined)?.id
          const described = typeof id === 'string' ? modelCommands.describe(id) : null
          return described === null ? { ok: false, code: 'unknown-command', message: 'no such command' } : { ok: true, command, value: described }
        }
        return modelCommands.run(command, args)
      },
    })
    await server.start()
    port = server.state().port as number
    token = JSON.parse(readFileSync(server.endpointPath, 'utf8')).token
  })

  afterEach(async () => {
    await server.stop()
    resetDocumentHolder()
    rmSync(dir, { recursive: true, force: true })
  })

  function post(body: unknown): Promise<{ status: number; body: any }> {
    return new Promise((resolve, reject) => {
      const req = http.request({
        host: '127.0.0.1', port, path: '/mcp', method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}` },
      }, (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }))
      })
      req.on('error', reject)
      req.end(JSON.stringify(body))
    })
  }

  it('tools/list offers model_check_parameters with its own schema, and a call restores the model', async () => {
    const session = openModel()
    ok(await modelCommands.run('model.parameter.set', { name: 'w', expression: '40' }))
    await modelWithBody(session)
    const before = hashOf(session)

    const listed = await post({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    const tools = listed.body.result.tools as Array<{ name: string; title: string; description: string; inputSchema: { properties?: Record<string, unknown>; required?: string[] }; annotations: { readOnlyHint: boolean } }>
    const tool = tools.find((entry) => entry.name === 'model_check_parameters')
    // The listing is the registry: the probe is offered like every other command.
    expect(tool?.title).toBe('model.check_parameters')
    expect(Object.keys(tool?.inputSchema.properties ?? {}).sort()).toEqual(['report', 'set'])
    expect(tool?.inputSchema.required).toEqual(['set'])
    expect(tool?.annotations.readOnlyHint).toBe(false)
    // Its net effect is nothing, and the description says so instead of promising a step.
    expect(tool?.description).toContain('Net effect: nothing')
    expect(tool?.description).not.toContain('One successful call is one step')

    const called = await post({
      jsonrpc: '2.0', id: 2, method: 'tools/call',
      params: { name: 'model_check_parameters', arguments: { set: [{ name: 'w', expression: '80' }], report: ['measure'] } },
    })
    expect(called.body.result.isError).toBe(false)
    expect(called.body.result.structuredContent).toMatchObject({ ok: true, command: 'model.check_parameters' })
    expect(called.body.result.structuredContent.value).toMatchObject({ restored: true, held: [] })
    expect(called.body.result.structuredContent.value.measured.volume_mm3).toBe(80)
    // End to end, through the server: the model is exactly as it was before the call.
    expect(hashOf(session)).toBe(before)
    expect(session.params.valueOf('w')).toBe(40)
  })
})
