import '../../lib/cam/operationManifest'
import {it,expect,vi} from 'vitest'
import {planNonCuttingLink,type NonCuttingLinkInput} from '../../kernel/linking/nonCuttingLink'
import {linkRuntime} from '../../kernel/linking/runtime'
import {ZDexelField} from '../../cam3d/stock'

const from={x:0,y:0,z:0},to={x:10,y:0,z:0}
function input():NonCuttingLinkInput {
  // The return corridor was machined from the original stock; a freshly
  // authored low box cannot certify removal under the shared floor policy.
  const bounds={minX:-5,minY:-5,minZ:-3,maxX:15,maxY:5,maxZ:5}
  const cleared=ZDexelField.fromBox({...bounds,maxZ:-1},.1)
  const stock=linkRuntime().stock({stockBounds:bounds,remaining:{bounds,nx:cleared.nx,ny:cleared.ny,
    resolutionMm:cleared.cell,topZ:cleared.top,bottomZ:bounds.minZ}})!

  return {from,to,cutter:{kind:'ball',diameter:2},
    stock,
    clearanceZ:10,retractTravelCount:2,
    retract:[{...from,z:10,t:'rapid',role:'rapid'},{...to,z:10,t:'rapid',role:'rapid'},
      {...to,z:2,t:'feed',role:'plunge'},{...to,t:'feed',role:'plunge'}],
    candidates:[{moves:[{...from,z:2,t:'rapid'},{...from,y:2,z:2,t:'rapid'},{...to,y:2,z:2,t:'rapid'},{...to,z:2,t:'rapid'}],resumeEntryAt:3}],
    machine:{rapidRate:6000,feedRate:1000,plungeRate:300,floorHopMm:.3}}
}
it('avoids stock proofs for arrivals whose optimistic fixed-speed flight already loses',()=>{
  const runtime=linkRuntime(),price=runtime.price
  const originalGap=runtime.clearGap
  if(!originalGap)throw new Error('Production gap proof is not installed')
  const clear=vi.spyOn(runtime,'clear'),gap=vi.fn(originalGap)
  runtime.clearGap=gap
  // Same exact prices; a truthy motion fact disables the fixed-speed shortcut
  // and supplies the original full-search oracle without another stock model.
  vi.spyOn(runtime,'price').mockImplementation((a,m,facts)=>price(a,m,{...facts,motion:null}))
  try {
    const request=input(),actual=planNonCuttingLink(request),fastCalls=clear.mock.calls.length+gap.mock.calls.length
    clear.mockClear();gap.mockClear()
    const expected=planNonCuttingLink({...request,machine:{...request.machine,motion:{axisAccelerations:{}}}})
    expect(actual).toEqual(expected)
    expect(fastCalls).toBeLessThan(clear.mock.calls.length+gap.mock.calls.length)
  } finally {runtime.clearGap=originalGap;vi.restoreAllMocks()}
})
it('keeps the full-search result with zero hop, axis caps, feed overrides and near ties',()=>{
  const runtime=linkRuntime(),price=runtime.price
  vi.spyOn(runtime,'price').mockImplementation((a,m,facts)=>price(a,m,{...facts,motion:null}))
  try {
    for(const hop of [0,.001,.3])for(const plungeRate of [300,5999.999999,6000]) {
      const request=input()
      request.machine={...request.machine,floorHopMm:hop,plungeRate,maxVelocityMmMin:{x:1200,y:4000,z:500},
        feeds:{feedRate:1000,plungeRate,rampRate:150,leadInRate:100,leadOutRate:200,fastTraverseRate:6000,finishRate:500}}
      expect(planNonCuttingLink(request)).toEqual(planNonCuttingLink({...request,machine:{...request.machine,motion:{axisAccelerations:{}}}}))
    }
  } finally {vi.restoreAllMocks()}
})
