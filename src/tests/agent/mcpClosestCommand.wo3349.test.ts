// WO-3349: an unknown command id answers with the closest ids it could have meant
// (SolidCraft round-4 item 6, docs/research/solidcraft-recon/ROUND-4.md:189-191).
//
// The pure rules first (normalized edit distance inside max(2, len / 4), or a dotted
// word the two ids share), then the same rules as the real registry and the real MCP
// server answer them, because the sentence an agent reads is the product here.

import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ElementMap, FeatureDag, createModelSession } from '../../doc'
import { LEGACY_MODEL_ITEM_ID, registerModelSession, resetDocumentHolder } from '../../doc/documentHolder'
import { modelCommands } from '../../lib/agent/commands'
import { closestCommandIds, editDistance, looksLikePackedArguments, normalizeCommandId, unknownCommandMessage } from '../../lib/agent/model/closestCommand'

const require = createRequire(import.meta.url)
const { createMcpServer, closestIds } = require('../../../electron/mcp/server.cjs') as {
  createMcpServer: (options: unknown) => { start: () => Promise<unknown>; stop: () => Promise<unknown>; state: () => { port: number | null }; endpointPath: string }
  closestIds: (name: string, known: readonly string[], limit?: number) => string[]
}

const KNOWN = ['model.parameter.set', 'model.parameters', 'model.undo', 'model.redo', 'model.extrude', 'model.fillet', 'model.chamfer', 'model.hole', 'model.revolve', 'model.summary', 'model.sketch.create', 'model.feature.delete']

function openModel() {
  const session = createModelSession({
    modelItemId: LEGACY_MODEL_ITEM_ID,
    dag: new FeatureDag(),
    map: new ElementMap(),
    kernelOp: async () => ({ ok: true, diagnostics: [] }),
  })
  registerModelSession(session)
  return session
}

afterEach(() => resetDocumentHolder())

describe('WO-3349 closest command: the rules', () => {
  it('ids are compared on letters and digits only, and the distance is a plain edit distance', () => {
    expect(normalizeCommandId('model.extrude')).toBe('modelextrude')
    expect(normalizeCommandId('Model_Extrude')).toBe('modelextrude')
    expect(editDistance('modelextrude', 'modelextrude')).toBe(0)
    expect(editDistance('modelextrud', 'modelextrude')).toBe(1)
    expect(editDistance('', 'abc')).toBe(3)
  })

  it('a near miss and a shared word both find the id, nearest first, at most three', () => {
    expect(closestCommandIds('model.extrud', KNOWN)).toEqual(['model.extrude'])
    // The MCP tool-name spelling of the same id is the same id.
    expect(closestCommandIds('model_extrude', KNOWN)).toEqual(['model.extrude'])
    expect(closestCommandIds('model.parameter', KNOWN)).toEqual(['model.parameters', 'model.parameter.set'])
    expect(closestCommandIds('model.feature.delete.extra', KNOWN)).toContain('model.feature.delete')
    expect(closestCommandIds('qqqzzz', KNOWN)).toEqual([])
    const many = [...KNOWN, 'model.extrude.thin', 'model.extrude.thick']
    const hints = closestCommandIds('model.extrude', many, 3)
    expect(hints).toContain('model.extrude.thin')
    expect(hints.length).toBeLessThanOrEqual(3)
    // The family word every id shares is not a match on its own.
    expect(closestCommandIds('model.qqqzzz', KNOWN)).toEqual([])
  })

  it('an id with arguments packed into it is named as such, and the words are one plain sentence', () => {
    expect(looksLikePackedArguments('model.parameter.set width=40')).toBe(true)
    expect(looksLikePackedArguments('model.parameter.set({"name":"w"})')).toBe(true)
    expect(looksLikePackedArguments('model.extrud')).toBe(false)
    expect(unknownCommandMessage('model.extrud', KNOWN)).toBe(
      '"model.extrud" is not a model command; closest: model.extrude. Ask for the list of commands to see what is available.',
    )
    expect(unknownCommandMessage('model.parameter.set width=40', KNOWN)).toBe(
      '"model.parameter.set width=40" is not a model command; closest: model.parameter.set, and ids carry no parameters (send them as the call\'s arguments). Ask for the list of commands to see what is available.',
    )
    expect(unknownCommandMessage('qqqzzz', KNOWN)).toBe(
      '"qqqzzz" is not a model command. Ask for the list of commands to see what is available.',
    )
  })
})

describe('WO-3349 closest command: the registry and the MCP server say it', () => {
  it('the real registry answers model.extrud with the closest id, and an unknown id with none', async () => {
    openModel()
    const near = await modelCommands.run('model.extrud', {})
    expect(near).toMatchObject({ ok: false, code: 'unknown-command' })
    if (near.ok) throw new Error('unreachable')
    expect(near.message).toContain('closest: model.extrude')
    const far = await modelCommands.run('zzz', {})
    if (far.ok) throw new Error('unreachable')
    expect(far.message).not.toContain('closest:')
    expect(far.message.split(/(?<=[.!?])\s+/)).toHaveLength(2)
    // Every id the registry really holds is a candidate: nothing is hard-coded here.
    expect(closestCommandIds('model.paramters', modelCommands.list().map((c) => c.id))).toContain('model.parameters')
  })

  it('the server\'s copy of the rule answers exactly what the registry\'s rule answers', () => {
    const known = modelCommands.list().map((c) => c.id)
    for (const id of ['model.extrud', 'model_paramters', 'model.parameter', 'model_hole', 'model.extrude', 'model.feature.delet', 'qqq', 'model.extrude.thin width=40']) {
      expect(closestIds(id, known), id).toEqual(closestCommandIds(id, known))
    }
  })

  let dir: string
  let server: ReturnType<typeof createMcpServer>
  let port: number
  let token: string

  beforeEach(async () => {
    resetDocumentHolder()
    dir = mkdtempSync(path.join(os.tmpdir(), 'wo3349-closest-'))
    server = createMcpServer({
      endpointDir: path.join(dir, 'mcp'),
      version: '9.9.9',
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

  function callTool(name: string): Promise<{ status: number; body: any }> {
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
      req.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {} } }))
    })
  }

  it('an agent that mistypes a tool name is told the id it meant, or that ids carry no parameters', async () => {
    openModel()
    const mistyped = await callTool('model_extrud')
    expect(mistyped.body.error.code).toBe(-32602)
    expect(mistyped.body.error.message).toBe(
      'Unknown tool: model_extrud; closest: model.extrude. Ask for tools/list to see what LienCAM offers.',
    )
    const packed = await callTool('model_parameter_set width=40')
    expect(packed.body.error.code).toBe(-32602)
    expect(packed.body.error.message).toBe(
      'Unknown tool: model_parameter_set width=40; closest: model.parameter.set, and tool names carry no parameters (send them as the call\'s arguments). Ask for tools/list to see what LienCAM offers.',
    )
    // A name with nothing near it keeps the plain sentence and invents no hint.
    const nothing = await callTool('qqqzzz')
    expect(nothing.body.error.message).toBe('Unknown tool: qqqzzz. Ask for tools/list to see what LienCAM offers.')
  })
})
