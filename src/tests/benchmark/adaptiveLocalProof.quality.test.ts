import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
// Frozen production returns, not authored toolpaths: the before/after Generate
// matrix supplies application truth. These bounded 0.05 mm controls pin its
// worst stock witnesses against the actual predecessor stock at that return.
// Owner 11-04 / 11-07 / C10a (11-08): safety and quality replace contacting pins.
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { expect, it } from 'vitest'
import type { IrMove } from '../../cam3d/ir/types'
import { ZDexelField, maxTraverseIntrusion, removeSweep } from '../../cam3d/stock'
import { forEachLinearSweep } from '../../cam3d/rough/replayStock'
import { enforceTraverseSafety } from '../../cam3d/rough/traverseSafety'
import { effectiveMoveRole, isStockCuttingRole } from '../../lib/cam/stockCuttingRoles'
import { departureArrivalPhase } from '../../kernel/linking/linkPhase'
const witnesses=[...['plate','knob'].flatMap(fixture=>['adaptive_clearing_2d','adaptive_3d'].map(family=>({fixture,family}))),
 {fixture:'knob',family:'historical-adaptive_3d'}]
// The fifth clip is the owner's exact archived 2.816 mm contact, move 13590.
// Its predecessor grid is anchored at the independently proved standing column.
for(const {fixture,family} of witnesses) {
 it(`${fixture} ${family}: clears its frozen production witness at 0.05 mm`,()=>{
  const data=JSON.parse(gunzipSync(readFileSync(fixturePath(`src/tests/fixtures/adaptive-links-clear-2026-11-08/${fixture}/${family}-local.json.gz`))).toString())
  const c=data.control,source=ZDexelField.fromColumnTops(c.stock,c.stock.tops,c.stock.bottom)
  const measure=(moves:IrMove[])=>{
   const field=source.clone();let from=c.from,body=0,gap=0
   // The window starts where the predecessor cut ended. Architect 2026-11-11
   // P1-B: a proved fed wall transition (shared departureArrivalPhase) is
   // exempt from the 1 mm side gap only; its flight endpoint keeps the gap,
   // and its sweep keeps the full cutter-contact proof.
   const complete=[{...c.from,t:'feed',role:'cut'},...moves]
   for(const [k,move] of moves.entries()) {
    const cutting=isStockCuttingRole(effectiveMoveRole({type:move.t==='rapid'?'rapid':'feed',role:move.role}))
    const end=cutting?undefined:departureArrivalPhase(complete,k+1,field.cell)?.flightEndpoint
    forEachLinearSweep(from,move,.0005,sweep=>{
     if(cutting) {removeSweep(field,sweep,c.cutter,'analytic');return}
     const lateral=sweep.x0!==sweep.x1||sweep.y0!==sweep.y1
     if(!lateral&&sweep.z1>=sweep.z0)return
     body=Math.max(body,maxTraverseIntrusion(field,sweep,c.cutter).intrusionMm)
     const gapSweep=end?{x0:end.x,y0:end.y,z0:end.z,x1:end.x,y1:end.y,z1:end.z}:sweep
     if(lateral)gap=Math.max(gap,maxTraverseIntrusion(field,gapSweep,{kind:'flat',diameter:c.cutter.diameter+2}).intrusionMm)
    });from=move
   }
   return {body,gap}
  }
  expect(Math.max(...Object.values(measure(c.moves))),'frozen old motion must expose its stock defect').toBeGreaterThan(.05)
  const safe=enforceTraverseSafety(c.moves,{stock:source.clone(),cutter:c.cutter,clearanceZ:c.clearanceZ,materialTopZ:c.materialTopZ,
   initialTip:c.from,stockProven:true,sharedLinking:{motion:{rapidRate:8000,feedRate:800,plungeRate:200,floorHopMm:.3}}})
  const proof=measure(safe.moves)
  expect(proof.body).toBeLessThanOrEqual(.001)
  expect(proof.gap).toBeLessThanOrEqual(.001)
  expect(safe.moves.at(-1)).toMatchObject({x:c.moves.at(-1).x,y:c.moves.at(-1).y,z:c.moves.at(-1).z})
 })
}
