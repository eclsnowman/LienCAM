// Explicit manual negative-control setup used only by the attribution config.
// Bypass the new final proof while retaining all planners, emitted cutting
// geometry, original guards and retained-model gates. Never imported by app.
import { vi } from 'vitest'
vi.mock('../../cam3d/rough/traverseSafety', async importOriginal => {
 const actual=await importOriginal<typeof import('../../cam3d/rough/traverseSafety')>()
 const {typedMock}=await import('../support/typedMock')
 return typedMock<typeof import('../../cam3d/rough/traverseSafety')>({...actual,enforceTraverseSafety:(moves,input)=>input.sharedLinking?{
  moves:[...moves],lastTip:moves.at(-1)??input.initialTip,
  report:{checked:0,rerouted:0,reroutedHitMaterial:0,reroutedUnprovable:0,liftedForHeadroom:0,
   minLowTravelGapMm:Infinity,descentsChecked:0,descentsFedDown:0,raisedOverWorkholding:0,worstIntrusionMm:-Infinity},
 }:actual.enforceTraverseSafety(moves,input)})
})
