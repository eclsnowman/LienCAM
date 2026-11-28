// Geometry/binding fixtures must include the machining that made a pilot hole
// or exposed a boss. A target face alone is not evidence of removed raw stock.
// Generate the preparation through the same store/worker entry as the thread.
import {useCamStore} from '../../store'
import {remainingStockBefore} from '../../store/toolReachInputs'
import {makeOp,makeTool} from '../post/helpers'
import {buildDrillBoreSmartHeightIntent,buildPlanarRoughSmartHeightIntent,buildFaceSmartHeightIntent} from '../../lib/cam/smartHeights'
import {legacyHeightIntentForOperation} from '../../lib/cam/heightIntent'
import type {ImportedGeometry,Loop2D} from '../../types'

export async function preclearThreadStock(input:{setupId:string;stockId:string;
 bounds:{min:{x:number;y:number;z:number};max:{x:number;y:number;z:number}};
 cylinders:{x:number;y:number;radius:number}[];kind:'internal'|'external';floorZ:number;partTopZ?:number;mayStopShort?:boolean}) {
 const {min,max}=input.bounds,id='thread-fixture-preparation',geoId=id+'-geometry'
 const loops:Loop2D[]=input.cylinders.map((c,i)=>({id:`${geoId}~circle-${i}`,closed:true,type:input.kind==='external'?'hole':'contour',layerId:geoId+'-layer',area:64*c.radius*c.radius*Math.sin(Math.PI/64),
  points:Array.from({length:128},(_,k)=>({x:c.x+c.radius*Math.cos(k*Math.PI/64),y:c.y+c.radius*Math.sin(k*Math.PI/64)}))}))
 if(input.kind==='external')loops.unshift({id:geoId+'~outside',closed:true,type:'contour',layerId:geoId+'-layer',area:(max.x-min.x)*(max.y-min.y),points:[{x:min.x,y:min.y},{x:max.x,y:min.y},{x:max.x,y:max.y},{x:min.x,y:max.y}]})
 const points=loops.flatMap(l=>l.points),box=points.reduce((b,p)=>({minX:Math.min(b.minX,p.x),minY:Math.min(b.minY,p.y),maxX:Math.max(b.maxX,p.x),maxY:Math.max(b.maxY,p.y)}),{minX:Infinity,minY:Infinity,maxX:-Infinity,maxY:-Infinity})
 const geometry={id:geoId,name:'Machining before threading',filename:'',type:'curves_2d',format:'svg',loaded:true,
  position:{x:0,y:0,z:0},rotation:{x:0,y:0,z:0},stockId:input.stockId,stockIdLocked:true,loops,layers2d:[{id:geoId+'-layer',name:'Preparation',color:'#8fa8ff',visible:true,sourceType:'import'}],
  boundingBox:{min:{x:box.minX,y:box.minY,z:0},max:{x:box.maxX,y:box.maxY,z:0},size:{x:box.maxX-box.minX,y:box.maxY-box.minY,z:0},center:{x:(box.minX+box.maxX)/2,y:(box.minY+box.maxY)/2,z:0}}} as ImportedGeometry
 const tool=makeTool({id:id+'-tool',name:'Preparation end mill',diameter:input.kind==='external'?4:2,shankDiameter:input.kind==='external'?4:2,fluteLength:60,shoulderLength:65,overallLength:80,lengthBelowHolder:65,toolNumber:20})
 const setup=useCamStore.getState().project.setups.find(s=>s.id===input.setupId)!
 const wcs=setup.wcs.origin.z,top=max.z-wcs,bottom=input.floorZ-wcs
 const heights={clearanceHeight:top+15,clearanceHeightMode:'absolute' as const,retractHeight:top+5,feedHeight:top+1,topHeight:top,topHeightMode:'absolute' as const,bottomHeight:bottom,bottomHeightMode:'absolute' as const,minimizeZTravel:false}
 const type=input.kind==='internal'?'bore':'pocket_2d'
 const params={geometryId:geoId,loopIds:loops.map(l=>l.id),geometrySource:'loop',heightReference:'wcs',planeOffset:0,
  ...(type==='bore'?{targetDiameter:input.cylinders[0].radius*2,sortStrategy:'by_x',direction:'climb',holeDepth:top-bottom}:{fillStrategy:'outside_in',direction:'climb',finishContour:true,stayDown:false})}
 const op=makeOp({id,name:'Prepare stock before threading',type,toolId:tool.id,status:'pending',toolpathMoves:undefined,params,
  geometrySelections:loops.map(l=>l.id),heights,passes:{stepdown:top-bottom,stepover:input.kind==='external'?2:1,stockToLeave:0,finishPasses:1,springPasses:0},
  linking:{entryType:'plunge',rampAngle:3,rampLength:0,leadInRadius:0,leadOutRadius:0,},
  smartHeight:{kind:'smart_v2',intent:type==='bore'
    ?buildDrillBoreSmartHeightIntent({operationType:'bore',setupId:setup.id,safetyIntent:legacyHeightIntentForOperation({type,heights,params}),mode:'explicit_depth',geometryIds:[geoId],explicitStartWcsMm:top,explicitEndWcsMm:bottom})
    :buildPlanarRoughSmartHeightIntent({operationType:'pocket_2d',setupId:setup.id,safetyIntent:legacyHeightIntentForOperation({type,heights,params}),mode:'explicit_depth',geometryIds:[geoId],explicitTargetWcsMm:bottom})}})
 useCamStore.setState(state=>({toolLibrary:[...state.toolLibrary.filter(t=>t.id!==tool.id),tool],project:{...state.project,
  geometry:[...state.project.geometry.filter(g=>g.id!==geoId),geometry],setups:state.project.setups.map(s=>s.id===setup.id?{...s,operations:[op,...s.operations.filter(o=>o.id!==id)]}:s)}}))
 if(input.partTopZ!==undefined&&input.partTopZ<max.z){
   const faceHeights={...heights,bottomHeight:input.partTopZ-wcs}
   const faceParams={boundarySource:'stock',geometryId:'__stock__',loopIds:[],stockOffset:0,boundaryContainment:'outside',avoidanceLoopIds:[],pattern:'zigzag',passAngle:0,direction:'both_ways',passExtension:3,floorStockToLeave:0,finishPass:false,entryType:'plunge',keepToolDown:true,transition:'straight',tolerance:0.01,heightReference:'stock_top',planeOffset:0}
   const face=makeOp({id:id+'-face',name:'Face the prepared part top',type:'face',toolId:tool.id,status:'pending',toolpathMoves:undefined,
     heights:faceHeights,passes:op.passes,linking:op.linking,params:faceParams,
     smartHeight:{kind:'smart_v2',intent:buildFaceSmartHeightIntent({setupId:setup.id,stockId:input.stockId,safetyIntent:legacyHeightIntentForOperation({type:'face',heights:faceHeights,params:faceParams}),mode:'explicit_depth',explicitTargetWcsMm:input.partTopZ-wcs})}})
   useCamStore.setState(state=>({project:{...state.project,setups:state.project.setups.map(s=>s.id===setup.id?{...s,operations:[face,...s.operations]}:s)}}))
   await useCamStore.getState().computeOperationToolpath(setup.id,face.id)
   const result=useCamStore.getState().project.setups.find(s=>s.id===setup.id)!.operations.find(o=>o.id===face.id)!
   if(result.status!=='ready'||result.reachShortfall)throw new Error('Thread fixture face: '+(result.errorMessage??result.status))
 }
 await useCamStore.getState().computeOperationToolpath(setup.id,id)
 const result=useCamStore.getState().project.setups.find(s=>s.id===setup.id)!.operations.find(o=>o.id===id)!
 if(result.status!=='ready')throw new Error('Thread fixture preparation: '+(result.errorMessage??result.status))
 if(result.reachShortfall&&!input.mayStopShort)throw new Error('Thread fixture preparation must reach its entire authored floor.')
 if(input.kind==='external'){
  const preceding=useCamStore.getState().project.setups.find(s=>s.id===setup.id)!.operations.filter(o=>o.id.startsWith(id))
  const material=remainingStockBefore(preceding.map(o=>({enabled:o.enabled,status:o.status,toolpathMoves:o.toolpathMoves,tool})),input.bounds)!.stock
  for(const c of input.cylinders){const i=Math.floor((c.x-material.bounds.minX)/material.resolutionMm),j=Math.floor((c.y-material.bounds.minY)/material.resolutionMm)
   if(material.topZ[j*material.nx+i]<(input.partTopZ??max.z)-0.001)throw new Error('Thread fixture preparation removed its boss; it must remain a Pocket island.')}
 }
 return id
}
