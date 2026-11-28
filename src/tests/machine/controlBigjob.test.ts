// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as textTools from '../../lib/gcode/text'
import { textProgramHoldLine } from '../../lib/machine/machineSession'
import { currentMoveTrailPoints, firstRemainingMoveIndex } from '../../components/machine/ProgramPreview'
import type { ProgramPath } from '../../lib/machine/programPath'
import { CNCViewport } from '../../lib/viewport/CNCViewport'
import * as THREE from 'three'
import { SimulatedController } from '../../lib/machine/simulatedController'

afterEach(() => vi.restoreAllMocks())

describe('large Control program live work', () => {
  it.each([120, 120658])('does not re-read %i source lines for progress and hold readouts', count => {
    const text = ['G21 G90', ...Array.from({length:count - 3}, (_,i) => `G1 X${i % 2} F600`), 'M1', 'M30'].join('\n')
    const job = {phase:'streaming', ackedSourceLine:2, sentSourceLine:count}
    expect(textProgramHoldLine(text, job, 0)).toBe(count - 1)
    const strip = vi.spyOn(textTools, 'stripGcodeComments')
    for (let i = 0; i < 20; i++) {
      expect(textProgramHoldLine(text, {...job, ackedSourceLine:count - 2, phase:i % 2 ? 'paused' : 'streaming'}, i)).toBe(count - 1)
    }
    // Operation counts avoid flaky wall-clock assertions. Main walks the full
    // file twice per readout, even if it has not moved to another source line.
    expect(strip).toHaveBeenCalledTimes(0)
  })

  it('refreshes pause analysis when the immutable source is replaced', () => {
    const job = {phase:'paused', ackedSourceLine:2, sentSourceLine:4}
    expect(textProgramHoldLine('G1 X1\nM0\nG1 X2\nM30', job, 1)).toBe(2)
    expect(textProgramHoldLine('G1 X1\nG1 X2\nM1\nM30', job, 1)).toBe(3)
    expect(textProgramHoldLine('G1 X1\nG1 X2\nM1\nM30', {...job,phase:'complete'}, 1)).toBe(3)
  })

  it.each([120, 120658])('bounds late preview cursor work independently of %i moves', count => {
    let reads = 0
    const ids = new Proxy(Array.from({length:count}, (_,i) => i + 1), {
      get(target, key, receiver) {
        if (typeof key === 'string' && /^\d+$/.test(key)) reads++
        return Reflect.get(target, key, receiver)
      },
    })
    const path: ProgramPath = {
      moves:Array.from({length:count}, (_,i) => ({type:'feed',x:i,y:0,z:0})), moveLines:ids,
    }
    expect(firstRemainingMoveIndex(path, count)).toBe(count - 1)
    currentMoveTrailPoints(path, count, 0)
    reads = 0
    for (let i = 0; i < 20; i++) {
      expect(firstRemainingMoveIndex(path, count - i)).toBe(count - i - 1)
      expect(currentMoveTrailPoints(path, count - i, 0)).not.toBeNull()
    }
    expect(reads).toBeLessThan(100)
  })

  it('keeps nonmonotonic step ids, missing-motion steps and duplicate chords in source order', () => {
    const path: ProgramPath = {moves:[90,7,7,3].map(x => ({type:'feed',x,y:0,z:0})),moveLines:[90,7,7,3]}
    const order = [90,99,7,100,3,101]
    expect(firstRemainingMoveIndex(path, 99, order)).toBe(1)
    expect(firstRemainingMoveIndex(path, 100, order)).toBe(3)
    expect(firstRemainingMoveIndex(path, 101, order)).toBe(4)
    expect(firstRemainingMoveIndex(path, 8)).toBe(0)
    expect(firstRemainingMoveIndex(path, 7)).toBe(1)
    expect(currentMoveTrailPoints(path, 7, 0)).toHaveLength(3)
  })

  it('advances remaining-only preview by draw range without rebuilding loaded GPU buffers', () => {
    // Exercise the production viewport methods without constructing WebGL in
    // jsdom. The same indexed buffers back the full and remaining views.
    const vp = Object.create(CNCViewport.prototype) as CNCViewport
    const geometry = new THREE.BufferGeometry()
    const positions = new THREE.BufferAttribute(new Float32Array(120658 * 6), 3)
    geometry.setAttribute('position', positions)
    const body = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial())
    const split = {body,segRawIndex:Int32Array.from({length:120658},(_,i)=>i),color:0xffffff,dashed:false,dimmed:null}
    Object.assign(vp, {toolpathDoneSplits:new Map([['cut',split]]),toolpathDoneBoundary:null,toolpathRemainingOnly:false})
    const rebuild = vi.spyOn(vp, 'renderToolpath')
    const overlay = vi.spyOn(vp, 'setSimulationToolpathPreview')
    vp.setToolpathRemainingOnly(true)
    for (const cursor of [1, 60000, 120657]) {
      vp.setToolpathDoneBoundary(cursor)
      expect(geometry.drawRange.start).toBe(cursor * 2)
      expect(geometry.getAttribute('position')).toBe(positions)
      expect(body.material.depthTest).toBe(false)
      expect(split.dimmed).toBeNull()
    }
    vp.setToolpathRemainingOnly(false)
    expect(body.material.depthTest).toBe(true)
    vp.setToolpathDoneBoundary(null)
    expect(geometry.drawRange.start).toBe(0)
    expect(rebuild).not.toHaveBeenCalled()
    expect(overlay).not.toHaveBeenCalled()
  })

  it('reports simulator queue occupancy without walking pending program blocks', () => {
    const ctrl = new SimulatedController({})
    const queue = new Proxy(Array.from({length:658}, () => ({program:true})), {get(target,key,receiver) {
      if (key === 'filter') throw new Error('A live readout walked the whole program queue')
      return Reflect.get(target,key,receiver)
    }})
    Object.assign(ctrl, {queue,state:'hold',programActive:true,programTotal:120658,programSent:120000})
    expect(ctrl.programProgress().queuedOnController).toBe(658)
    expect(ctrl.status().buffer?.moves).toBe(658)
    Object.assign(ctrl, {queue:[],state:'idle',programActive:false})
    expect(ctrl.programProgress().queuedOnController).toBe(0)
    expect(ctrl.status().buffer?.moves).toBe(0)
  })
})
