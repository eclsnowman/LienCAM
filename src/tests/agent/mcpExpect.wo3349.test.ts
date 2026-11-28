// WO-3349: an edit says what it expects and is told when it missed (SolidCraft round-4
// item 6, docs/research/solidcraft-recon/ROUND-4.md:180-196).
//
// Everything here runs on the real chain: the real model registry on a real
// ModelSession, and -- in the last block -- the real MCP server (electron/mcp/server.cjs)
// over a real 127.0.0.1 listener, exactly as an agent reaches it. The kernel op is the
// usual "ok" stub; the volume is the kernel's own measure('volume') of the handles the
// page lends the session (setLiveBodySource), which is where the product reads it, and
// the boxes are what the Model page publishes about its Bodies list (setBodyBounds).
//
// Failing-first and the negative controls: src/tests/evidence/WO-3349/failing-first.json
// and src/tests/evidence/WO-3349/fix-proof-volume-after-edit.json.

import { createRequire } from 'node:module'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ElementMap, FeatureDag, createModelSession, type ModelSession } from '../../doc'
import { LEGACY_MODEL_ITEM_ID, registerModelSession, resetDocumentHolder } from '../../doc/documentHolder'
import { stableStringify } from '../../doc/persist'
import { seedGenesisNodes } from '../../components/model3d/workbench/basePlanes'
import { modelCommands } from '../../lib/agent/commands'
import { setBodyBounds } from '../../lib/agent/model/expect'
import { setBodyFacts } from '../../lib/agent/model/summary'
import type { ModelBodyKernel } from '../../lib/geometry/partFeatureBinding'
import type { BodyHandle } from '../../geom/geom-service'
import type { ModelCommandResult, ModelCommandSuccess } from '../../lib/agent/registry'

const require = createRequire(import.meta.url)
const { createMcpServer } = require('../../../electron/mcp/server.cjs') as {
  createMcpServer: (options: unknown) => { start: () => Promise<unknown>; stop: () => Promise<unknown>; state: () => { running: boolean; port: number | null }; endpointPath: string }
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

/** The page end of a volume measurement, as the product really is: the session is lent
 *  the kernel and the handles the page holds (ModelSession.setLiveBodySource, WO-3202),
 *  and measure('volume') answers for the model AS IT STANDS at the call -- which is what
 *  the real kernel does. A fixture cannot publish a number the edit never reached, which
 *  is exactly how the stale-Bodies-state defect went unseen by the first round. */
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

/** A model with one body (Extrude F1) and a parameter, as the Model page builds it. */
async function modelWithBody(session: ModelSession, volume = 8000): Promise<void> {
  session.dag.insertNode({
    id: 'sketch3d:SK1',
    kind: 'sketch',
    consumes: ['datum:XY'],
    payload: { name: 'Sketch on XY', planeNodeId: 'datum:XY', sketch: {}, regions: [{ sketchId: 'SK1', loops: [] }] },
  })
  const extruded = await modelCommands.run('model.extrude', { sketchId: 'sketch3d:SK1', distance: 10 })
  if (!extruded.ok) throw new Error(`fixture extrude failed: ${extruded.message}`)
  installKernel(session, () => volume)
}

afterEach(() => resetDocumentHolder())

function ok(result: ModelCommandResult): ModelCommandSuccess<any> {
  if (!result.ok) throw new Error(`expected success, got ${result.code}: ${result.message}`)
  return result
}

function refused(result: ModelCommandResult): { ok: false; code: string; message: string; path?: string } {
  if (result.ok) throw new Error('expected a refusal')
  return result as { ok: false; code: string; message: string; path?: string }
}

function fingerprint(session: ModelSession) {
  return {
    dag: stableStringify(JSON.parse(session.dag.serialize())),
    depth: session.history.size(),
    revision: session.revision(),
    parameters: session.params.names().map((name) => `${name}=${session.params.expressionOf(name)}`).join(','),
  }
}

const set = (args: unknown, options = {}): Promise<ModelCommandResult> =>
  modelCommands.run('model.parameter.set', args as Record<string, unknown>, options)

describe('WO-3349 expect T1: a malformed expect is refused before anything runs', () => {
  it('wrong type, unknown key, empty expect, a box upside down: each refused with its own path, model unchanged', async () => {
    const session = openModel()
    ok(await set({ name: 'w', expression: '40' }))
    const before = fingerprint(session)
    const cases: Array<[string, unknown, string]> = [
      ['not an object', 5, '$.expect'],
      ['checks nothing', {}, '$.expect'],
      ['volume is text', { volume_mm3: '8000' }, '$.expect.volume_mm3'],
      ['unknown key', { volume_mm3: 8000, nope: 1 }, '$.expect.nope'],
      ['tol above one', { volume_mm3: 8000, tol: 2 }, '$.expect.tol'],
      ['bodies is not whole', { bodies: 1.5 }, '$.expect.bodies'],
      ['box upside down', { bbox: { min: { x: 0, y: 0, z: 0 }, max: { x: -1, y: 1, z: 1 } } }, '$.expect.bbox'],
    ]
    for (const [name, expectValue, expectedPath] of cases) {
      const result = refused(await set({ name: 'w', expression: '41', expect: expectValue }))
      expect(result.code, name).toBe('invalid-arguments')
      expect(result.path, name).toBe(expectedPath)
      expect(result.message, name).toMatch(/^[A-Z"].*[.]$/)
    }
    expect(fingerprint(session)).toEqual(before)
  })

  it('a read takes no expect, and a call without one reports no expectation at all', async () => {
    const session = openModel()
    await modelWithBody(session)
    const read = refused(await modelCommands.run('model.summary', { expect: { bodies: 1 } }))
    expect(read.code).toBe('invalid-arguments')
    expect(read.path).toBe('$.expect')
    // WO-3349 outcome 5: no expect, no change to what a command returns.
    const plain = ok(await set({ name: 'w', expression: '40' }))
    expect('expectation' in plain).toBe(false)
    expect(Object.keys(plain).sort()).toEqual(['changed', 'command', 'diagnostics', 'ok', 'revision', 'status', 'step', 'value'])
  })

  it('the schema an agent reads carries expect on every command that changes the model, and on no read', () => {
    const edit = modelCommands.describe('model.parameter.set')?.input as { properties: Record<string, unknown> }
    expect(Object.keys(edit.properties).sort()).toEqual(['expect', 'expression', 'name'])
    expect((edit.properties.expect as { type: string }).type).toBe('object')
    const extrude = modelCommands.describe('model.extrude')?.input as { properties: Record<string, unknown> }
    expect(extrude.properties.expect).toBeDefined()
    const read = modelCommands.describe('model.summary')?.input as { properties: Record<string, unknown> }
    expect(read.properties.expect).toBeUndefined()
  })
})

describe('WO-3349 expect T2: a match is ok, and the report says what was measured', () => {
  it('the right volume and body count give ok, with measured and expected in the reply', async () => {
    const session = openModel()
    await modelWithBody(session, 8000)
    const result = ok(await set({ name: 'w', expression: '40', expect: { volume_mm3: 8000, bodies: 1 } }))
    expect(result.expectation).toEqual({
      ok: true,
      measured: { volume_mm3: 8000, bodies: 1, bbox: null },
      expected: { tol: 0.002, volume_mm3: 8000, bodies: 1 },
      mismatch: [],
    })
    expect(result.step).toBe('Agent: set w = 40')
    // The default relative tolerance is 0.2 % of the expectation: 16 mm3 of 8000.
    // At the boundary is inside; past it is a miss.
    const atTheBoundary = ok(await set({ name: 'w', expression: '40', expect: { volume_mm3: 8016 } }))
    expect(atTheBoundary.expectation?.ok).toBe(true)
    const outside = refused(await set({ name: 'w', expression: '40', expect: { volume_mm3: 8020 } }))
    expect(outside.code).toBe('expectation-mismatch')
    // An explicit tolerance widens the same measurement (1 % of 8000 is 80).
    const widened = ok(await set({ name: 'w', expression: '40', expect: { volume_mm3: 8080, tol: 0.01 } }))
    expect(widened.expectation?.ok).toBe(true)
    const exact = refused(await set({ name: 'w', expression: '40', expect: { volume_mm3: 8000.5, tol: 0 } }))
    expect(exact.message).toContain('tolerance 0 %')
  })

  it('a body box the page publishes is measured: the union of the live bodies boxes', async () => {
    const session = openModel()
    await modelWithBody(session)
    setBodyBounds(session, () => ({ F1: { min: { x: -10, y: -10, z: 0 }, max: { x: 10, y: 10, z: 5 } } }))
    const box = { min: { x: -10, y: -10, z: 0 }, max: { x: 10, y: 10, z: 5 } }
    const matched = ok(await set({ name: 'w', expression: '40', expect: { bbox: box } }))
    expect(matched.expectation?.measured.bbox).toEqual(box)
    const off = refused(await set({ name: 'w', expression: '40', expect: { bbox: { ...box, max: { x: 12, y: 10, z: 5 } } } }))
    expect(off.message).toContain('bbox: measured min (-10, -10, 0) max (10, 10, 5), expected min (-10, -10, 0) max (12, 10, 5)')
    setBodyBounds(session, null)
    // Withdrawn, the box is not measured and the reply says so instead of guessing.
    const gone = refused(await set({ name: 'w', expression: '40', expect: { bbox: box } }))
    expect(gone.message).toContain('bbox: the model has no body bounding box yet')
  })
})

describe('WO-3349 expect T3: a miss is a tool error with the miss first, and the edit is kept', () => {
  it('5 % off on volume: error first, edit recorded as its own Undo step, model still holds it', async () => {
    const session = openModel()
    await modelWithBody(session, 8000)
    const depth = session.history.size()
    const result = refused(await set({ name: 'w', expression: '42', expect: { volume_mm3: 7600 } }))
    expect(result.code).toBe('expectation-mismatch')
    expect(result.message.startsWith('Expectation not met: volume: measured 8000 mm3, expected 7600 mm3')).toBe(true)
    expect(result.message).toContain('+5.2632 %')
    expect(result.message).toContain('tolerance 0.2 %')
    expect(result.message).toContain('model.parameter.set kept the edit')
    // Kept: the step is the Undo step, the model holds the value, the history grew by one.
    const warning = result as unknown as ModelCommandSuccess<any>
    expect(warning.step).toBe('Agent: set w = 42')
    expect(session.params.valueOf('w')).toBe(42)
    expect(session.history.size()).toBe(depth + 1)
    expect(warning.revision).toBe(session.revision())
    expect(warning.expectation?.ok).toBe(false)
    expect(warning.expectation?.mismatch).toHaveLength(1)
    // The screen's Undo takes it back like any other step.
    await session.undo()
    expect(session.params.has('w')).toBe(false)
    expect(session.history.size()).toBe(depth)
  })

  it('a retry with the same requestId returns the same miss and never applies the edit twice', async () => {
    const session = openModel()
    await modelWithBody(session, 8000)
    const first = refused(await set({ name: 'w', expression: '42', expect: { volume_mm3: 7600 } }, { requestId: 'r-miss' }))
    const depth = session.history.size()
    const again = await set({ name: 'w', expression: '42', expect: { volume_mm3: 7600 } }, { requestId: 'r-miss' })
    expect(refused(again).message).toBe(first.message)
    expect(session.history.size()).toBe(depth)
  })

  it('an unmeasured model says the fact is missing; a wrong body count names both numbers', async () => {
    const session = openModel()
    await modelWithBody(session)
    session.setLiveBodySource(null) // no kernel lent: the model cannot say what it weighs
    const unmeasured = refused(await set({ name: 'w', expression: '40', expect: { volume_mm3: 8000 } }))
    expect(unmeasured.message).toContain('volume: the model has no measured volume yet, expected 8000 mm3')
    const bodies = refused(await set({ name: 'w', expression: '40', expect: { bodies: 2 } }))
    expect(bodies.message).toContain('bodies: measured 1, expected 2')
    // Every miss is listed, in order, in one sentence.
    const two = refused(await set({ name: 'w', expression: '40', expect: { volume_mm3: 1, bodies: 3 } }))
    expect(two.message).toContain('; ')
    expect((two as unknown as { expectation: { mismatch: string[] } }).expectation.mismatch).toHaveLength(2)
  })
})

// ---- the measurement is the edited model's, not the page's cached state ------

describe('WO-3349 expect T6: the volume reported is the model this call built', () => {
  /** The page's Bodies state as it stands while an agent's edit lands: the volume of
   *  the model BEFORE that edit, refreshed only from the change notice afterwards
   *  (SolidsWorkbenchPage's session.subscribe -> fullResync -> kernel measure). The
   *  first round of this order read exactly this and reported it as "measured". */
  const staleFacts = (session: ModelSession, volume: number) => setBodyFacts(session, () => ({ F1: { volume } }))

  it('a matching expect is a match even though the page still shows the old volume', async () => {
    const session = openModel()
    ok(await set({ name: 'w', expression: '40' }))
    await modelWithBody(session)
    installKernel(session, () => (session.params.valueOf('w') ?? 0) * 100) // the kernel measures the model as it stands
    staleFacts(session, 4000)
    // w 40 -> 80: the edited model is 8000 mm3. The page still says 4000.
    const matched = ok(await set({ name: 'w', expression: '80', expect: { volume_mm3: 8000 } }))
    expect(matched.expectation?.measured.volume_mm3).toBe(8000)
    expect(matched.expectation).toMatchObject({ ok: true, mismatch: [] })
  })

  it('an expect of the pre-edit volume is a miss: the stale number is never reported as measured', async () => {
    const session = openModel()
    ok(await set({ name: 'w', expression: '40' }))
    await modelWithBody(session)
    installKernel(session, () => (session.params.valueOf('w') ?? 0) * 100)
    staleFacts(session, 4000)
    const missed = refused(await set({ name: 'w', expression: '80', expect: { volume_mm3: 4000 } }))
    expect(missed.code).toBe('expectation-mismatch')
    expect(missed.message).toContain('volume: measured 8000 mm3, expected 4000 mm3')
    // The edit is kept, as for any other miss.
    expect(session.params.valueOf('w')).toBe(80)
  })

  it('a body the kernel refuses leaves the volume unmeasured, not stale', async () => {
    const session = openModel()
    ok(await set({ name: 'w', expression: '40' }))
    await modelWithBody(session)
    installKernel(session, () => (session.params.valueOf('w') ?? 0) * 100)
    staleFacts(session, 4000)
    // The page's facts stay behind; the kernel cannot answer for this body any more
    // (an open shell, a handle that went away). The reply must not fall back to 4000.
    session.setLiveBodySource({ handleOf: () => undefined, kernel: () => null })
    const missed = refused(await set({ name: 'w', expression: '80', expect: { volume_mm3: 4000 } }))
    expect(missed.code).toBe('expectation-mismatch')
    expect(missed.message).toContain('volume: the model has no measured volume yet, expected 4000 mm3')
  })
})

// ---- the same thing through the real MCP server ------------------------------

interface Raw { status: number; headers: http.IncomingHttpHeaders; body: any }

function rawPost(port: number, body: unknown, headers: Record<string, string> = {}): Promise<Raw> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers } }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: text === '' ? null : JSON.parse(text) })
      })
    })
    req.on('error', reject)
    req.end(body === undefined ? '' : JSON.stringify(body))
  })
}

describe('WO-3349 T5: the MCP connection publishes expect and reports a miss as a tool error', () => {
  let dir: string
  let server: ReturnType<typeof createMcpServer>
  let port: number
  let token: string

  beforeEach(async () => {
    resetDocumentHolder()
    dir = mkdtempSync(path.join(os.tmpdir(), 'wo3349-'))
    server = createMcpServer({
      endpointDir: path.join(dir, 'mcp'),
      version: '9.9.9',
      // The page end of the WO-2995 channel: the real registry, which is what the
      // renderer bridge calls once the request reaches the window.
      request: async (command: string, args?: unknown) => {
        if (command === 'list_commands') return { ok: true, command, value: modelCommands.list() }
        if (command === 'describe_command') {
          const id = (args as { id?: string } | undefined)?.id
          const described = typeof id === 'string' ? modelCommands.describe(id) : null
          return described === null
            ? { ok: false, code: 'unknown-command', message: `"${String(id)}" is not a model command.` }
            : { ok: true, command, value: described }
        }
        return modelCommands.run(command, args)
      },
    })
    await server.start()
    port = server.state().port as number
    token = JSON.parse(readFileSync(server.endpointPath, 'utf8')).token
    expect(existsSync(server.endpointPath)).toBe(true)
  })

  afterEach(async () => {
    await server.stop()
    resetDocumentHolder()
    rmSync(dir, { recursive: true, force: true })
  })

  const auth = () => ({ Authorization: `Bearer ${token}` })

  it('initialize teaches the four habits, and every edit tool shows expect in its schema', async () => {
    const hello = await rawPost(port, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'wo3349', version: '1' } } }, auth())
    const instructions = hello.body.result.instructions as string
    expect(instructions).toContain('Plan the numbers first')
    expect(instructions).toContain('Build in batches')
    expect(instructions).toContain('optional expect')
    expect(instructions).toContain('An ok result alone proves nothing')
    expect(instructions).toContain('No CAM and no machine commands')
    expect(hello.body.result.serverInfo).toMatchObject({ name: 'liencam' })

    const listed = await rawPost(port, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, auth())
    const tools = listed.body.result.tools as Array<{ name: string; inputSchema: { properties?: Record<string, unknown> } }>
    const edit = tools.find((tool) => tool.name === 'model_parameter_set')
    expect(Object.keys(edit?.inputSchema.properties ?? {}).sort()).toEqual(['expect', 'expression', 'name'])
    const read = tools.find((tool) => tool.name === 'model_summary')
    expect(read?.inputSchema.properties?.expect).toBeUndefined()
  })

  it('a call with a miss is isError with the miss first, and structuredContent still carries the edit', async () => {
    const session = openModel()
    await modelWithBody(session, 8000)
    const missed = await rawPost(port, {
      jsonrpc: '2.0', id: 3, method: 'tools/call',
      params: { name: 'model_parameter_set', arguments: { name: 'w', expression: '40', expect: { volume_mm3: 7600 } } },
    }, auth())
    expect(missed.body.result.isError).toBe(true)
    expect(missed.body.result.content[0].text).toBe(missed.body.result.structuredContent.message)
    expect(missed.body.result.content[0].text.startsWith('Expectation not met: volume: measured 8000 mm3, expected 7600 mm3')).toBe(true)
    expect(missed.body.result.structuredContent).toMatchObject({
      ok: false,
      code: 'expectation-mismatch',
      command: 'model.parameter.set',
      step: 'Agent: set w = 40',
      expectation: { ok: false },
    })
    expect(session.params.valueOf('w')).toBe(40)

    const matched = await rawPost(port, {
      jsonrpc: '2.0', id: 4, method: 'tools/call',
      params: { name: 'model_parameter_set', arguments: { name: 'w', expression: '41', expect: { volume_mm3: 8000, bodies: 1 } } },
    }, auth())
    expect(matched.body.result.isError).toBe(false)
    expect(matched.body.result.structuredContent.expectation).toMatchObject({ ok: true, mismatch: [] })
  })
})
