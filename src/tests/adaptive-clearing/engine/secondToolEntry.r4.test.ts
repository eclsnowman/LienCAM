import {expect,it,vi} from 'vitest'
import {writeFileSync} from 'node:fs'
import {typedMock} from '../../support/typedMock'
import {planChain} from '../../benchmark/chainRunner'
import {alpha3Chains} from '../../benchmark/registry'

it('both declared pocket tools publish productive cutting after stock-proved return planning',async()=>{
  const requests:unknown[]=[]
  vi.doMock('../../../store',async importOriginal=>{
    const actual=await importOriginal<typeof import('../../../store')>()
    const compute=actual.useCamStore.getState().computeOperationToolpath
    actual.useCamStore.setState({computeOperationToolpath:async(...args)=>{
      // Install the existing recorder in the scene's fresh module graph.
      const engine=await import('../../../lib/cam/adaptiveClearing2d/engine/processFeature')
      engine.setProcessFeatureRequestRecorder(request=>requests.push(JSON.parse(JSON.stringify(request))))
      try { return await compute(...args) }
      finally { engine.setProcessFeatureRequestRecorder(null) }
    }})
    return typedMock<typeof import('../../../store')>({...actual})
  })
  try {
    const chain=alpha3Chains().find(c=>c.id==='engagement-pocket-adaptive_clearing_2d-declared')!
    const result=await planChain(chain)
    if(process.env.SECOND_TOOL_EVIDENCE)writeFileSync(process.env.SECOND_TOOL_EVIDENCE,JSON.stringify({result,requests}))
    expect(result.steps).toHaveLength(2)
    for(const step of result.steps){
      expect(step.status,`${step.stepId}: ${step.operatorText}`).toBe('ready')
      expect(step.moves.filter(m=>m.role==='cut').length,step.stepId).toBeGreaterThan(0)
    }
  } finally { vi.doUnmock('../../../store') }
},240_000)
