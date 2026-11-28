import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildContourToolpath } from '../../lib/cam/contour2d'
import { ensureClipperReady } from '../../lib/cam/face2d/clipperOffset'
import { prepareProfileClearSpace } from '../../lib/cam/holderClearanceGate'
import { checkClearSpaceCandidateSweep, checkChamferEngagementSweep } from '../../lib/cam/holderClearance'
import { planProfilePass } from '../../lib/cam/profileEntry'
import type { ToolpathMove } from '../../types'
import { buildChamferToolpath } from '../../lib/cam/chamfer2d'
import { defaultChamferParams, defaultContourParams, defaultHeights, defaultLinking, defaultPasses } from '../../kernel/parameterDefaults'
import type { ChamferWorkerPayload } from '../../lib/cam/types'

await ensureClipperReady()

export function profilePayload(): ChamferWorkerPayload {
  return {
    opId: 'test', setupId: 'setup', wcsOrigin: { x: 0, y: 0, z: 0 },
    params: { ...defaultChamferParams, loopSides: {}, loopIds: [] },
    heights: { ...defaultHeights, topHeightMode: 'absolute', topHeight: 0, feedHeight: 2, bottomHeight: -1 },
    passes: { ...defaultPasses, stepdown: 1 }, linking: { ...defaultLinking, entryType: 'plunge' },
    tool: { id: 'tool', name: 'Chamfer', type: 'chamfer_mill', diameter: 6, angleFromAxisDeg: 45,
      fluteLength: 12, shankDiameter: 6, overallLength: 50, numberOfFlutes: 2,
      material: 'carbide', coating: 'none', notes: '',
      feedsAndSpeeds: { default: { rpm: 10000, feedRate: 400, plungeRate: 150, depthOfCut: 1, stepover: 1 } } },
    loops: [{ id: 'outer', closed: true, type: 'contour', points: [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 20 }, { x: 0, y: 20 }] }],
    stockBlock: { min: { x: 0, y: 0, z: -8 }, max: { x: 30, y: 20, z: 0 } },
    entryEvidence: { frame: 'world', stockSource: 'loaded-stock-envelope', dispatch: { opId: 'test', setupId: 'setup' },
      workholding: { complete: true, omissions: [] } },
  }
}

describe('one profile entry and exit rule', () => {
  it('defaults new Chamfer and Contour to free space and keeps the chamfer tip cutting', () => {
    expect(defaultChamferParams.entryPolicy).toBe('clear_space')
    expect(defaultContourParams).toMatchObject({ entryPolicy: 'clear_space' })
    expect(defaultChamferParams.tipOffset).toBeGreaterThan(0)
  })
  it('enters a stock-edge chamfer from air and leaves it before retracting', () => {
    const p = profilePayload()
    const moves = buildChamferToolpath(p)
    const lead = moves.findIndex(m => m.role === 'lead_in')
    expect(lead).toBeGreaterThan(0)
    const descent = moves[lead - 1]
    expect(descent.z).toBe(p.heights.feedHeight)
    expect(descent.x < 0 || descent.x > 30 || descent.y < 0 || descent.y > 20).toBe(true)
    const out = moves.findLastIndex(m => m.role === 'lead_out')
    expect(out).toBeGreaterThan(lead)
    expect(moves[out + 1].z).toBeGreaterThan(moves[out].z)
  })
  it('uses the same air descent, overlap and lead-out on an outside Contour at each depth', () => {
    const source = profilePayload()
    const p = { ...source, params: { ...defaultContourParams }, tool: { ...source.tool, type: 'flat_end_mill' as const },
      heights: { ...source.heights, bottomHeight: -3 }, passes: { ...source.passes, overlapMm: 1 } }
    const notes: string[] = []
    const moves = buildContourToolpath(p, undefined, n => notes.push(n))
    expect(notes.filter(n => !n.includes('3D tangent arc'))).toEqual([])
    expect(moves.filter((m, i) => m.role === 'lead_in' && moves[i - 1]?.role !== 'lead_in')).toHaveLength(3)
    expect(moves.filter((m, i) => m.role === 'lead_out' && moves[i - 1]?.role !== 'lead_out')).toHaveLength(3)
    const input = prepareProfileClearSpace(p).input!
    for (let i = 1; i < moves.length; i++) {
      const m = moves[i], prev = moves[i - 1]
      if ((m.role === 'rapid' || m.role === 'plunge') && m.z < prev.z) {
        expect(checkClearSpaceCandidateSweep({ ...input, from: prev, to: m }).status).toBe('clear')
      }
    }
    for (const depth of [-1, -2, -3]) {
      const cut = moves.filter(m => m.role === 'cut' && m.z === depth)
      const start = cut[0], end = cut.at(-1)!
      expect(Math.hypot(end.x - start.x, end.y - start.y)).toBeCloseTo(1)
    }
  })
  it('honours an explicitly saved authored plunge', () => {
    const p = profilePayload()
    p.params.entryPolicy = 'authored'
    p.linking.entryType = 'plunge'
    expect(buildChamferToolpath(p).some(m => m.role === 'plunge')).toBe(true)
    expect(buildChamferToolpath(p).some(m => m.role === 'lead_out')).toBe(false)
  })
  it('checks every automatic chamfer descent without cutting permission', () => {
    const p = profilePayload()
    const moves = buildChamferToolpath(p)
    const input = prepareProfileClearSpace(p).input!
    const descents: ToolpathMove[] = []
    for (let i = 1; i < moves.length; i++) {
      const m = moves[i], prev = moves[i - 1]
      if (m.z < prev.z && m.role !== 'lead_in') {
        descents.push(m)
        expect(checkClearSpaceCandidateSweep({ ...input, from: prev, to: m }).status).toBe('clear')
      }
    }
    expect(descents.length).toBeGreaterThan(0)
  })

  it('uses the shared circular leads on a two-point open Contour', () => {
    const source = profilePayload()
    const p = { ...source, params: { ...defaultContourParams, pathType: 'open' as const, openSide: 'right' as const },
      tool: { ...source.tool, type: 'flat_end_mill' as const }, stockBounds: source.stockBlock,
      loops: [{ id: 'edge', type: 'contour' as const, closed: false, points: [{ x: 0, y: 0 }, { x: 30, y: 0 }] }] }
    const moves = buildContourToolpath(p)
    expect(moves.filter(m => m.role === 'lead_in').length).toBeGreaterThan(2)
    expect(moves.filter(m => m.role === 'lead_out').length).toBeGreaterThan(2)
    expect(moves.filter(m => m.role === 'cut')).toHaveLength(1)
  })
  it('keeps tab heights and gives a tabbed outside Contour a free-space start', () => {
    const source = profilePayload()
    const p = { ...source, params: { ...defaultContourParams, tabs: true, tabWidth: 3, tabHeight: 1, tabCount: 2 },
      tool: { ...source.tool, type: 'flat_end_mill' as const }, stockBottomZ: -3,
      heights: { ...source.heights, bottomHeight: -3 }, passes: { ...source.passes, stepdown: 3, overlapMm: 1 } }
    const notes: string[] = []
    const moves = buildContourToolpath(p, undefined, n => notes.push(n))
    expect(notes.filter(n => !n.includes('3D tangent arc'))).toEqual([])
    expect(moves.some(m => m.role === 'lead_in')).toBe(true)
    expect(moves.some(m => m.role === 'cut' && m.z === -2)).toBe(true)
    expect(moves.some(m => m.role === 'cut' && m.z === -3)).toBe(true)
  })

  it('ships no zero-tip Chamfer in Example Projects', () => {
    for (const name of readdirSync('Example Projects').filter(n => n.endsWith('.camproject'))) {
      const project = JSON.parse(readFileSync(`Example Projects/${name}`, 'utf8'))
      for (const setup of project.setups) for (const op of setup.operations) {
        if (op.type === 'chamfer') expect(op.params.tipOffset, `${name}: ${op.name}`).toBeGreaterThan(0)
      }
    }
  })

  it('does not grant circular-lead cutting permission to a stock-crossing approach or descent', () => {
    const p = profilePayload(), input = prepareProfileClearSpace(p).input!
    const cut = { path: p.loops[0].points, z: -1.5, leadChord: true }
    expect(checkChamferEngagementSweep({ ...input, from: { x: 15, y: 8, z: -1.5 }, to: { x: 15, y: 0, z: -1.5 } }, cut).status).toBe('collision')
    expect(checkChamferEngagementSweep({ ...input, from: { x: 15, y: 0, z: 2 }, to: { x: 15, y: 0, z: -1.5 } }, cut).status).toBe('not-checked')
  })

  it('keeps trochoidal roughing while sharing its entry and finishing exit', { timeout: 60000 }, () => {
    const source = profilePayload()
    const p = { ...source, params: { ...defaultContourParams, roughingStyle: 'trochoidal' as const,
      trochoidalWidth: 9, trochoidalAdvance: 0.75 }, tool: { ...source.tool, type: 'flat_end_mill' as const },
      passes: { ...source.passes, stockToLeave: 0.5, overlapMm: 1 } }
    const moves = buildContourToolpath(p)
    expect(moves.filter(m => m.role === 'cut').length).toBeGreaterThan(100)
    expect(moves.filter((m, i) => m.role === 'lead_in' && moves[i - 1]?.role !== 'lead_in')).toHaveLength(2)
    expect(moves.filter((m, i) => m.role === 'lead_out' && moves[i - 1]?.role !== 'lead_out')).toHaveLength(2)
    expect(moves.some(m => m.role === 'ramp')).toBe(false)
  })

  // Spec E2 (Owner 11-13, replacing the old refusal): "Use the best entry that fits there and say so in one line".
  // Owner 11-13 (no auto-plunge, binding; spec E2): the next entry that fits is a path ramp, said once.
  it('ramps along the path and says so once when neither an air landing nor a trochoidal helix fits', { timeout: 60000 }, () => {
    const source = profilePayload()
    const p = { ...source, params: { ...defaultContourParams, roughingStyle: 'trochoidal' as const,
      trochoidalWidth: 0.75, trochoidalAdvance: 0.25 }, tool: { ...source.tool, type: 'flat_end_mill' as const, diameter: 0.5, shankDiameter: 0.5 },
      loops: [{ ...source.loops[0], points: [{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 2 }, { x: 0, y: 2 }] }],
      stockBlock: { min: { x: -5, y: -5, z: -8 }, max: { x: 8, y: 7, z: 0 } },
      passes: { ...source.passes, stockToLeave: 0.1, finishPasses: 0, overlapMm: 1 } }
    const lines: string[] = []
    const moves = buildContourToolpath(p, undefined, line => lines.push(line))
    const ramps = moves.filter(m => m.role === 'ramp')
    expect(ramps.length).toBeGreaterThan(0)
    const cutFeed = moves.find(m => m.role === 'cut')!.feed!
    expect(ramps.every(m => m.feed! < cutFeed), 'ramps are slow').toBe(true)
    expect(moves.some(m => m.role === 'helix' || m.role === 'plunge')).toBe(false)
    expect(lines.filter(l => l.includes('trying a path ramp'))).toHaveLength(1)
  })

})

// Owner 2026-11-07 11:00 AM Central: round-2 regression controls.
describe('round 2: free-space-sized 3D arcs and profile ramps', () => {
  const pass = () => {
    const source = profilePayload()
    return { path: [{ x: 5, y: -8 }, { x: 25, y: -8 }], closed: false, isOuter: true, normalSign: 1, zCut: -1.5, feedZ: 2, retractZ: 5, clearanceZ: 15,
      feedRate: 400, plungeRate: 150, overlapMm: 1, input: prepareProfileClearSpace(source).input!,
      loopId: 'round2', loopIndex: 0 }
  }
  it('chooses a full tool-diameter tangent quarter circle when the surrounding air fits it', () => {
    const p = pass(), moves = planProfilePass(p)!
    const first = moves.findIndex(m => m.role === 'lead_in')
    const anchor = moves.findLast(m => m.role === 'lead_in')!
    const start = moves[first - 1]
    // A quarter circle has equal normal and tangent offsets equal to its radius.
    expect(Math.abs(anchor.x - start.x)).toBeCloseTo(6)
    expect(Math.abs(anchor.y - start.y)).toBeCloseTo(6)
  })
  it.each([0.25, 2, 8])('sets the shared arc radius to %s mm when it fits', radius => {
    const p = pass(), notes: string[] = []
    const moves = planProfilePass({ ...p, leadInOutSizeMm: radius, notify: n => notes.push(n) })!
    const first = moves.findIndex(m => m.role === 'lead_in'), anchor = moves.findLast(m => m.role === 'lead_in')!
    expect(Math.hypot(anchor.x - moves[first - 1].x, anchor.y - moves[first - 1].y) / Math.SQRT2).toBeCloseTo(radius)
    expect(notes.some(n => n.startsWith('Lead-in/out size '))).toBe(false)
  })
  it('clamps a requested arc against a fixture and explains the actual entry and exit sizes', () => {
    const p = pass(), notes: string[] = []
    const fixture = { originX: -2, originY: -15, cell: 2, nx: 1, ny: 1,
      spanStart: new Uint32Array([0, 2]), spanZ: new Float64Array([-4, 8]) }
    const moves = planProfilePass({ ...p, leadInOutSizeMm: 6, input: { ...p.input, workholding: [fixture] }, notify: n=>notes.push(n) })!
    const first = moves.findIndex(m => m.role === 'lead_in'), anchor = moves.findLast(m => m.role === 'lead_in')!
    const radius = Math.hypot(anchor.x-moves[first-1].x,anchor.y-moves[first-1].y)/Math.SQRT2
    expect(radius).toBeLessThan(6)
    expect(notes.filter(n=>n.startsWith('Lead-in/out size '))).toHaveLength(1)
    expect(notes.find(n=>n.startsWith('Lead-in/out size '))).toContain(`entry ${radius.toFixed(3)} mm`)
    for(let i=1;i<moves.length;i++) expect(checkClearSpaceCandidateSweep({...p.input,workholding:[fixture],from:moves[i-1],to:moves[i]}).status).toBe('clear')
  })
  it.each(['contour','chamfer'])('%s passes a saved size to the shared planner', family => {
    const source=profilePayload(), notes: string[]=[]
    source.linking.leadInOutSizeMm=4
    const moves=family==='chamfer' ? buildChamferToolpath(source,undefined,n=>notes.push(n)) : buildContourToolpath({...source,params:{...defaultContourParams},tool:{...source.tool,type:'flat_end_mill'}},undefined,n=>notes.push(n))
    expect(moves.some(m=>m.role==='lead_in')).toBe(true)
    expect(notes.some(n=>n.includes('entry radius 4.000 mm'))).toBe(true)
  })
  it('descends while arcing from feed height and mirrors the lead-out up to feed height', () => {
    const p = pass(), moves = planProfilePass(p)!
    const first = moves.findIndex(m => m.role === 'lead_in'), last = moves.findLastIndex(m => m.role === 'lead_in')
    expect(moves[first - 1].z).toBe(p.feedZ)
    expect(moves.slice(first, last + 1).every((m, i) => m.z < moves[first + i - 1].z &&
      Math.hypot(m.x - moves[first + i - 1].x, m.y - moves[first + i - 1].y) > 0)).toBe(true)
    expect(moves[last].z).toBe(p.zCut)
    expect(moves.findLast(m => m.role === 'lead_out')!.z).toBe(p.feedZ)
    expect(moves.some(m => m.role === 'plunge')).toBe(false)
  })
  it.each(['contour', 'chamfer'])('%s keeps an authored profile ramp without any sideways lead', family => {
    const source = profilePayload()
    source.linking.entryType = 'ramp_linear'
    if (family === 'contour') delete source.passes.overlapMm
    const moves = family === 'chamfer' ? buildChamferToolpath(source) : buildContourToolpath({ ...source,
      params: { ...defaultContourParams }, tool: { ...source.tool, type: 'flat_end_mill' } })
    expect(moves.some(m => m.role === 'ramp')).toBe(true)
    expect(moves.some(m => m.role === 'lead_in' || m.role === 'lead_out')).toBe(false)
    if (family === 'contour') {
      const contour = { ...source, params: { ...defaultContourParams }, tool: { ...source.tool, type: 'flat_end_mill' as const } }
      const authored = buildContourToolpath({ ...contour, params: { ...contour.params, entryPolicy: 'authored' } })
      expect(moves).toEqual(authored)
      // Omission must keep the same zero overlap as the pre-#628 ramp.
      expect(moves).toEqual(buildContourToolpath({ ...contour, passes: { ...contour.passes, overlapMm: 0 } }))
    }
  })
  it.each(['contour', 'chamfer'])('%s does not treat missing fixture meshes as a clear ramp fallback', family => {
    const source = profilePayload()
    source.linking.entryType = 'ramp_linear'
    source.entryEvidence = { ...source.entryEvidence!, workholding: { complete: false, omissions: [{ instanceId: 'unreadable-vise', reason: 'missing mesh' }] } }
    const build = () => family === 'chamfer' ? buildChamferToolpath(source) : buildContourToolpath({ ...source,
      params: { ...defaultContourParams }, tool: { ...source.tool, type: 'flat_end_mill' } })
    expect(build).toThrow(/workholding/i)
  })
  it('shrinks the arc to the largest swept space clear of a nearby clamp', () => {
    const p = pass()
    const fixture = { originX: -2, originY: -15, cell: 2, nx: 1, ny: 1,
      spanStart: new Uint32Array([0, 2]), spanZ: new Float64Array([-4, 8]) }
    const moves = planProfilePass({ ...p, input: { ...p.input, workholding: [fixture] } })!
    expect(moves).toBeDefined()
    const first = moves.findIndex(m => m.role === 'lead_in'), start = moves[first - 1]
    const anchor = moves.findLast(m => m.role === 'lead_in')!
    const radius = Math.abs(anchor.x - start.x)
    expect(radius).toBeGreaterThanOrEqual(0.75)
    expect(radius).toBeLessThan(6)
    for (let i = 1; i < moves.length; i++) {
      const from = moves[i - 1], to = moves[i]
      // Stock is away from this isolated control: no cutting permission used.
      expect(checkClearSpaceCandidateSweep({ ...p.input, workholding: [fixture], from, to }).status).toBe('clear')
    }
    // The larger arc is a negative control against the SAME fixture solid.
    const unobstructed = planProfilePass(p)!
    const contacts = unobstructed.slice(1).filter((to, i) => checkClearSpaceCandidateSweep({
      ...p.input, workholding: [fixture], from: unobstructed[i], to }).blocker?.obstacle === 'workholding')
    expect(contacts.length).toBeGreaterThan(0)
  })
  it('reports the existing fallback when even the minimum arc is blocked', () => {
    const p = pass(), notes: string[] = []
    const fixture = { originX: -20, originY: -30, cell: 60, nx: 1, ny: 1,
      spanStart: new Uint32Array([0, 2]), spanZ: new Float64Array([-10, 40]) }
    expect(planProfilePass({ ...p, input: { ...p.input, workholding: [fixture] }, notify: n => notes.push(n) })).toBeUndefined()
    expect(notes.join(' ')).toContain('existing profile ramp/helix')
  })
  it.each(['shank', 'holder'] as const)('includes a %s-only obstruction throughout the 3D arc', component => {
    const p = pass()
    const holder = { id: 'holder', name: 'holder', segments: [{ height: 10, lowerDiameter: 20, upperDiameter: 20 }] }
    const x = component === 'holder' ? 8 : 1
    const fixture = { originX: x, originY: -8, cell: 0.1, nx: 1, ny: 1,
      spanStart: new Uint32Array([0, 2]), spanZ: new Float64Array(component === 'shank' ? [18, 19] : [22, 23]) }
    const query = { ...p.input, tool: { ...p.input.tool, holderId: holder.id, lengthBelowHolder: 20 }, holder,
      workholding: [fixture], from: { x: 0, y: -8, z: 2 }, to: { x: 0.25, y: -8, z: -1.5 } }
    expect(checkChamferEngagementSweep(query, { path: p.path, z: p.zCut, leadChord: true })).toMatchObject({
      status: 'collision', blocker: { component, obstacle: 'workholding' } })
  })
  it('checks workholding on a coordinated 3D engagement, without a cutting exemption', () => {
    const p = pass()
    const fixture = { originX: 10, originY: -2, cell: 1, nx: 1, ny: 1,
      spanStart: new Uint32Array([0, 2]), spanZ: new Float64Array([-1, 8]) }
    const query = { ...p.input, workholding: [fixture], from: { x: 10, y: -2, z: 2 }, to: { x: 12, y: -1, z: -1.5 } }
    expect(checkChamferEngagementSweep(query, { path: p.path, z: p.zCut, leadChord: true })).toMatchObject({
      status: 'collision', blocker: { obstacle: 'workholding' } })
  })
})
