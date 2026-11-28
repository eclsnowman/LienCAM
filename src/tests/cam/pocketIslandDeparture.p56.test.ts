// Owner 2026-11-24 LATER-23: retained display quantization cannot turn a protected part into a fixture.
import {expect,it} from 'vitest'
import {readFileSync} from 'node:fs'
import {prepareProfileClearSpace} from '../../lib/cam/holderClearanceGate'
import type {PocketWorkerPayload} from '../../lib/cam/types'
it('classifies a Float32 display of a protected circular island as a part',()=>{
 const {payload}=JSON.parse(readFileSync('src/tests/fixtures/P5-6/pocket-request.json','utf8')) as {payload:PocketWorkerPayload}
 const ring=(n:number)=>Array.from({length:n},(_,i)=>({x:50+4*Math.cos(i*2*Math.PI/n),y:25+4*Math.sin(i*2*Math.PI/n)}))
 const display=ring(64), positions=Float32Array.from([10,18].flatMap(z=>display.flatMap(p=>[p.x,p.y,z])))
 const indices:number[]=[]
 for(let i=0;i<64;i++){const j=(i+1)%64;indices.push(i,j,j+64,i,j+64,i+64);if(i>0&&i<63)indices.push(0,j,i,64,64+i,64+j)}
 const prepared=prepareProfileClearSpace({...payload,
  entryPart:undefined,clearancePart:undefined,entryParts:[],workholding:[],
  entryKeepOuts:[{positions,indices:Uint32Array.from(indices)}],entryProtectedIslands:[ring(128)],
 },true)
 expect(prepared.input,prepared.reason).toBeDefined()
 expect(prepared.input!.part).toBeDefined()
 expect(prepared.input!.workholding).toHaveLength(0)
})
