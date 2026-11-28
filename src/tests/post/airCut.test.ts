import { describe, expect, it } from 'vitest'
import { createDefaultControllerDefinition, UNASSIGNED_PIN, type Project, type Setup } from '../../types'
import { computeMotionDigest, assertProgramContextMatchesProgram, prepareProgramContextAdoption, sha256Hex } from '../../lib/machine/programContext'
import { coolantMCodes, omitAccessoryWords } from '../../lib/gcode/accessoryWords'
import { prepareProgram } from '../../lib/gcode/text'
import { postProject, UCCNC_CONFIG, GRBL_CONFIG, importProgramContextFromGcode, encodeProgramContextEnvelope, appendProgramContextEnvelope } from '../../lib/post'
import { makeMachine, makeOp, makeTool, makeWcs, makeStock, move, stampGenerationCurrent } from './helpers'

function fixture(custom = false): Project {
  const tools = [makeTool({ id: 't1', name: 'Rough mill', toolNumber: 1 }), makeTool({ id: 't2', name: 'Finish mill', toolNumber: 2 })]
  const setup: Setup = { id: 's1', name: 'Medallion', notes: 'Keep setup context.', wcs: makeWcs(), stock: makeStock(), operations: tools.flatMap((tool, i) => [0, 1].map(j => makeOp({
    id: `op-${i}-${j}`, name: `Section ${i}-${j}`, toolId: tool.id,
    toolpathMoves: [move({ type: 'rapid', x: 10 + i + j, y: 20, z: 5 }), move({ type: 'feed', x: 30 + i + j, y: 20, z: 5, feed: 2000, role: 'cut' })],
  }))) }
  // P3-17 / TEST-WRONG: the outputs-only cast omitted the definition's required axes.
  const machine = makeMachine(custom ? { coolantCapability: { vacuum: { onCode: 'M100' } }, controllerDefinition: {
    ...createDefaultControllerDefinition([]),
    outputs: [{ name: 'Vacuum', role: 'vacuum', onCode: 'M100', offCode: 'M101', pin: { ...UNASSIGNED_PIN } }],
  } } : {})
  const project = { id: 'air-project', name: 'Air program', version: '1', machine, toolLibrary: tools, geometry: [], setups: [setup], activeSetupId: setup.id, notes: '', sceneStock: {}, createdAt: '', updatedAt: '', activeOperationId: null } as unknown as Project
  for (const op of setup.operations) stampGenerationCurrent(project, setup, op, tools.find(t => t.id === op.toolId)!)
  return project
}
const options = { mode: 'combined' as const, pauseBetweenSetups: false, baseName: 'air', ext: 'nc', programContext: true }
function posted(project = fixture(), extra = {}, config = UCCNC_CONFIG) {
  const result = postProject(project, project.setups, config, { ...options, ...extra })
  expect(result.ok, JSON.stringify(result.diagnostics)).toBe(true)
  return result.combined!
}
function body(text: string) { return text.split('\n').filter(line => !line.includes('LCX1') && !line.includes('air cut:')) }

describe('Owner 2026-11-10: air cut preserves motion and context', () => {
  it('F29 removes accessory-only lines and preserves every other program byte', () => {
    const project = fixture()
    const normal = posted(project)
    const air = posted(project, { noSpindle: true, noCoolant: true })
    const expected = body(normal.gcode).filter(line => !/^M(?:3 S\d+|5|7|8|9)$/.test(line))
    expect(body(air.gcode)).toEqual(expected)
    const imported = importProgramContextFromGcode(air.gcode)
    expect(imported.warning).toBeNull()
    expect(() => assertProgramContextMatchesProgram(imported.context, air.gcode)).not.toThrow()
  })
  it('loads an export with M3/M7 lines deleted, with context, names, spans and no warning', () => {
    const project = fixture()
    for (const tool of project.toolLibrary) tool.feedsAndSpeeds.default.coolant = 'mist'
    for (const op of project.setups[0].operations) stampGenerationCurrent(project, project.setups[0], op, project.toolLibrary.find(t => t.id === op.toolId)!)
    const normal = posted(project)
    expect(normal.gcode).toMatch(/^M3 S/m)
    expect(normal.gcode).toMatch(/^M7$/m)
    const edited = normal.gcode.split('\n').filter(line => !/^M3 S|^M7$/.test(line)).join('\n')
    const imported = importProgramContextFromGcode(edited)
    expect(imported.warning).toBeNull()
    expect(imported.context?.operations).toHaveLength(4)
    expect(imported.context?.operations.map(op => op.tool.name)).toEqual(['Rough mill', 'Rough mill', 'Finish mill', 'Finish mill'])
    expect(() => assertProgramContextMatchesProgram(imported.context, edited)).not.toThrow()
    const original = importProgramContextFromGcode(normal.gcode).context!
    for (let i = 0; i < 4; i++) {
      const op = imported.context!.operations[i]
      const before = original.operations[i]
      const motion = (text: string, start: number, end: number) => text.split('\n').slice(start - 1, end).filter(line => /G[0123](?: |$)/.test(line))
      expect(motion(edited, op.startLine, op.endLine)).toEqual(motion(normal.gcode, before.startLine, before.endLine))
    }
  })

  it.each(['X30', 'F2000', 'G54', 'G0', 'T2', 'M6', 'M30'])('still refuses a change to %s', word => {
    const normal = posted()
    expect(normal.gcode).toContain(word)
    const edited = normal.gcode.replace(word, { X30: 'X39', F2000: 'F2001', G54: 'G55', G0: 'G53 G0', T2: 'T3', M6: 'M0', M30: 'M2' }[word]!)
    const imported = importProgramContextFromGcode(edited)
    expect(imported.context).toBeNull()
    expect(imported.warning).toMatch(/motion digest does not match/)
  })

  it('binds arcs, all coordinates and feeds, machine coordinates and program order', () => {
    const original = 'G54\nT2 M6\nG0 X1 Y2 Z3\nG1 X4 F100\nG2 X5 Y6 I1 J2 F200\nG3 X7 Y8 R3\nG53 G0 Z0\nM30'
    for (const [from, to] of [['X1','X2'],['Y2','Y3'],['Z3','Z4'],['F100','F101'],['I1','I2'],['J2','J3'],['R3','R4'],['G2 ','G3 '],['G53 ',''],['G54','G55'],['T2','T3']]) {
      expect(computeMotionDigest(original.replace(from,to))).not.toBe(computeMotionDigest(original))
    }
    expect(computeMotionDigest('G1 X2\nG1 X1')).not.toBe(computeMotionDigest('G1 X1\nG1 X2'))
  })

  it.each([UCCNC_CONFIG, GRBL_CONFIG])('$id: each Post choice removes exactly accessory words and loads verified', config => {
    const project = fixture()
    const normal = posted(project, {}, config)
    for (const noSpindle of [false, true]) for (const noCoolant of [false, true]) {
      const air = posted(project, { noSpindle, noCoolant }, config)
      // Independent word oracle: retain every non-accessory byte, ignoring separators.
      const expected = body(normal.gcode).map(line => line.replace(/\([^)]*\)|;.*$/g, '').replace(noSpindle ? /\bM[345]\b|\bS\d+(?:\.\d+)?/g : /$^/g, '').replace(noCoolant ? /\bM[789]\b/g : /$^/g, '').replace(/\s/g,''))
      const actual = body(air.gcode).map(line => line.replace(/\([^)]*\)|;.*$/g, '').replace(/\s/g,''))
      // Owner 2026-11-11 F29: emptied accessory lines are removed.
      expect(actual.filter(Boolean)).toEqual(expected.filter(Boolean))
      const imported = importProgramContextFromGcode(air.gcode)
      expect(imported.warning).toBeNull()
      expect(imported.context?.motionDigest).toBe(importProgramContextFromGcode(normal.gcode).context?.motionDigest)
      expect(() => assertProgramContextMatchesProgram(imported.context, air.gcode)).not.toThrow()
      if (noSpindle || noCoolant) expect(air.gcode).toContain(`air cut: ${[noSpindle && 'no spindle', noCoolant && 'no coolant'].filter(Boolean).join(', ')}`)
    }
  })

  it('carries configured accessory codes and accepts removal/speed changes without a current machine', () => {
    const project = fixture(true)
    const normal = posted(project)
    expect(normal.gcode).toContain('M100')
    const edited = normal.gcode.replace(/^M100\n/gm, '').replace(/S12000/g, 'S1').replace(/^M8\n/gm, '')
    const imported = importProgramContextFromGcode(edited)
    expect(imported.warning).toBeNull()
    expect(imported.context?.motionDigest).toBe(computeMotionDigest(normal.gcode, project.machine))
    expect(body(posted(project, {noCoolant:true}).gcode).join('\n')).not.toMatch(/\bM(?:7|8|9|100|101)\b/)
    expect(computeMotionDigest('G1 X1\nM101', project.machine)).toBe(computeMotionDigest('G1 X1', project.machine))
  })

  it('keeps unchanged legacy exports verifiable under their original hash', () => {
    const normal = posted()
    const context = importProgramContextFromGcode(normal.gcode).context!
    const legacy = { ...context, operations: context.operations.map(({motionSpan: _, ...op}) => op), motionDigest: `sha256:${sha256Hex(prepareProgram(normal.gcode).lines.map(line => line.text).join('\n'))}` }
    const encoded = encodeProgramContextEnvelope(legacy, UCCNC_CONFIG)
    expect(encoded.ok).toBe(true)
    if (!encoded.ok) return
    const text = appendProgramContextEnvelope(body(normal.gcode).join('\n'), encoded.lines)
    expect(importProgramContextFromGcode(text).warning).toBeNull()
    expect(() => assertProgramContextMatchesProgram(importProgramContextFromGcode(text).context, text)).not.toThrow()
  })

  it('handles compact blocks and protects comments, parameters, dwell and other words', () => {
    const text = 'N10 G1X2Y3F40M03S[1000+#1]M7 (M3 S500) ; M8'
    expect(omitAccessoryWords(text, {noSpindle:true,noCoolant:true}, [7,8,9])).toBe('N10 G1X2Y3F40 (M3 S500) ; M8')
    expect(omitAccessoryWords('#<S100>=2 G4 P1 M30', {noSpindle:true,noCoolant:true}, [7,8,9])).toBe('#<S100>=2 G4 P1 M30')
    expect(coolantMCodes(fixture().machine)).not.toContain(6)
    const machine = fixture(true).machine
    machine.controllerDefinition!.outputs!.push({ name: 'Clamp', onCode: 'M120', offCode: 'M121', pin: null } as never)
    expect(coolantMCodes(machine)).not.toContain(120)
    expect(computeMotionDigest('G1 X1\nM120', machine)).not.toBe(computeMotionDigest('G1 X1', machine))
    expect(computeMotionDigest('/M3 S10\nG1 X1')).toBe(computeMotionDigest('G1 X1'))
    expect(computeMotionDigest('N10 M3 S10\nN20 G1 X2 S20 M7 F40')).toBe(computeMotionDigest('N20 G1 X2 F40'))
  })

  it('uses the same digest during asynchronous adoption', async () => {
    const text = posted().gcode
    const digest = computeMotionDigest(text)
    await prepareProgramContextAdoption(text, new AbortController().signal)
    expect(computeMotionDigest(text)).toBe(digest)
  })

  it('applies both switches to separate files and combined setup pauses without changing motion', () => {
    const project = fixture()
    const second = structuredClone(project.setups[0]); second.id = 's2'; second.wcs.fixtureOffset = 55
    project.setups.push(second)
    for (const op of second.operations) stampGenerationCurrent(project, second, op, project.toolLibrary.find(t => t.id === op.toolId)!)
    for (const mode of ['combined', 'separate'] as const) {
      const normal = postProject(project, project.setups, UCCNC_CONFIG, {...options, mode, pauseBetweenSetups:true})
      const air = postProject(project, project.setups, UCCNC_CONFIG, {...options, mode, pauseBetweenSetups:true, noSpindle:true, noCoolant:true})
      expect(air.ok).toBe(true)
      const normalFiles = normal.combined ? [normal.combined] : normal.files!.map(f=>f.result)
      const airFiles = air.combined ? [air.combined] : air.files!.map(f=>f.result)
      airFiles.forEach((file,i)=>{
        const imported = importProgramContextFromGcode(file.gcode)
        expect(imported.warning).toBeNull()
        expect(imported.context?.motionDigest).toBe(importProgramContextFromGcode(normalFiles[i].gcode).context?.motionDigest)
      })
    }
  })
})
