import { it, expect } from 'vitest'
import { buildAdaptiveClearingToolpath } from '../../lib/cam/adaptiveClearing2d/engine'

it('P1-94: only an entirely cleared operation gets a nothing-to-cut marker', async () => {
  const rect = (id: string, x: number, y: number, w: number, h: number) => ({ id, closed: true, type: 'contour', points: [
    {x,y}, {x:x+w,y}, {x:x+w,y:y+h}, {x,y:y+h},
  ] })
  const cell = 0.2, nx = 300, ny = 200
  const topZ = new Float32Array(nx * ny).fill(0)
  for (let j=0;j<ny;j++) for(let i=0;i<nx;i++) if(-5+(i+.5)*cell<35) topZ[j*nx+i]=-4
  const stock = {schemaVersion:1,representation:'z-dexel',bounds:{minX:-5,minY:-5,minZ:-10,maxX:55,maxY:35,maxZ:0},requestedResolutionMm:cell,resolutionMm:cell,warnings:[],nx,ny,bottomZ:-10,topZ}
  const tool = {id:'t1',name:'flat 6',type:'flat_end_mill',diameter:6,fluteLength:12,shankDiameter:6,overallLength:38,numberOfFlutes:2,material:'carbide',coating:'none',notes:'',feedsAndSpeeds:{default:{rpm:18000,feedRate:1200,plungeRate:300,rampFeedrate:610,depthOfCut:2,stepover:1.5}}}
  const width = 6.2
  for (const order of [0, 1, 2, 3]) {
    const notices: string[]=[]
    const payload = {opId:'op1',setupId:'s1',params:{geometryId:'g1',loopIds:[],stepDistance:1.5,thetaMax:Math.PI/3,climb:true,rampAngle:3,completionTolerance:1,helixDiameter:90,tolerance:.05,integralWallFollow:true,wallCleanupAsWeGo:true,loopbackFilletPct:25},heights:{clearanceHeight:15,clearanceHeightMode:'absolute',retractHeight:5,feedHeight:1,topHeight:0,topHeightMode:'absolute',bottomHeight:-4,bottomHeightMode:'absolute'},passes:{stepdown:2,stepover:1.5,stockToLeave:0,finishPasses:0,springPasses:0},linking:{entryType:'ramp_helical',rampAngle:3,rampLength:10,leadInRadius:0,leadOutRadius:0},tool,loops:[{id:'cleared',closed:true,type:'contour',points:Array.from({length:64},(_,i)=>({x:15+10*Math.cos(i*Math.PI/32),y:15+10*Math.sin(i*Math.PI/32)}))},rect('raw',40,0,width,width)],wcsOrigin:{x:0,y:0,z:0},remainingStock:stock}
    const [cleared, raw] = payload.loops
    payload.loops = order === 0 ? [cleared] : order === 1 ? [cleared, raw]
      : order === 2 ? [raw, cleared] : [rect('standing', 40, 0, 12, 12)]
    const moves = await buildAdaptiveClearingToolpath(payload as any, undefined, n => notices.push(n))
    const complete = notices.some(n => n.includes('already cleared the whole region'))
    console.log('P1-94-REGIONS', JSON.stringify({ order, moves: moves.length, complete, notices }))
    if (order === 0) {
      expect(complete).toBe(true)
      expect(moves).toHaveLength(1)
      expect(moves[0].type).toBe('rapid')
    } else if (order === 1 || order === 2) {
      expect(complete).toBe(false)
      expect(moves).toEqual([])
      expect(notices.some(n => n.includes('skipped'))).toBe(true)
    } else {
      expect(complete).toBe(false)
      expect(moves.some(m => m.type !== 'rapid' && m.z <= -4)).toBe(true)
    }
  }
}, 300000)
