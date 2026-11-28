// Browser adapter: called AFTER the production Generate promise completes.
import { chamferQualityTarget, profileQualityTarget, threadQualityTarget, vcarveQualityTarget } from './toolpathQualityTarget'
import { effectiveMaxDepth, vbitGeometry } from '../cam/vcarve2d'
import type { SecondSideTurn } from '../cam/flipSetup'
import type { Loop2D } from '../../types'
import type { MachineConfig, Operation, Tool, ToolHolder } from '../../types'
import type { Box3 } from '../../cam3d/stock'
import { ZDexelField } from '../../cam3d/stock'
import { BvhKernel } from '../../cam3d/kernel/bvhKernel'
import { resolveFeedrates } from '../cam/feedrates'
import { resolveFloorHopMm } from '../cam/moves'
import { machineCutTimeMotion } from '../simulation/machineCutTimeMotion'
import { measurePartSafety } from './toolpathPartSafety'
import { measureExactBallGouge } from './toolpathExactGouge'
import type { QualitySafetyMesh } from './toolpathQualityMesh'
import { cutterForReplay, isReplayTravel, replayRemove } from './toolpathReplay'
import { sampleArcMovesForLinearConsumers } from '../cam/toolpathArcSampling'
import type { ToolpathMove } from '../../types'
import type { SolidColumns } from '../cam/holderClearance'
import { scoreToolpath } from './toolpathQuality'
import { DEFAULT_STEEP_SHALLOW3D_PARAMS } from '../../kernel/parameterDefaults'
import { qualityHelixEntryRules, qualityRadialLimit, qualityStepoverMm, qualityFinalAllowances } from './toolpathQualityLimits'

export interface CaptureInput {
  operation: Operation
  holder?: ToolHolder
  workholding?: SolidColumns[]
  generateTimeMs?: number
  tool: Tool
  machine: MachineConfig
  stockBounds: Box3
  positions: Float32Array
  /** Independent CAD tessellation in the same world/setup frame as the moves. */
  partSafetyMesh?: QualitySafetyMesh
  /** True only when the selected source is a vector or stock footprint. */
  authoredProfile?: boolean
  fixture: string
  family: string
  cellMm: number
  retainPerMove: boolean
  targetLoops?: Loop2D[]
  /** Provenance of triangles already placed as the scored setup holds them. */
  targetSetup?: { id: string; parts: { geometryId: string; turn: SecondSideTurn | null }[] }
  /** Earlier operations in the same setup, replayed into the stock before scoring
   * (WO-2: a finish measured after a rough sees the roughed plate). */
  prior?: { moves: ToolpathMove[]; tool: Tool }[]
}
const digest=async (bytes: Uint8Array)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array(bytes))),v=>v.toString(16).padStart(2,'0')).join('')
// Runtime UUIDs identify imported entities but are not recipe changes. Geometry
// bytes and the complete authored recipe below carry comparison identity.
const stable=(value:unknown)=>JSON.parse(JSON.stringify(value,(_key,v)=>typeof v==='string'
  ?v.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,'<id>'):v))

/** The stepover behind a scallop target, or null when the operation has none. */
function scallopTargetStepoverMm(op: Operation, tool: Tool, family: string): number | null {
  const params=op.params as Record<string,unknown>,radius=tool.diameter/2
  if(typeof params.scallopHeight==='number')return 2*Math.sqrt(Math.max(0,radius**2-(radius-params.scallopHeight)**2))
  if(tool.type==='ball_end_mill'&&typeof params.stepover==='number')return qualityStepoverMm(op,tool,family)
  return null
}

export async function captureToolpathQuality(input: CaptureInput) {
  const {operation:op,tool,machine,positions,stockBounds}=input
  if(op.status!=='ready'||!op.toolpathMoves?.length)throw new Error(`Generate ${op.status}: ${op.errorMessage??'empty path'}`)
  if((!positions.length&&!input.authoredProfile)||positions.length%9)throw new Error('Production viewport triangle mesh is missing')
  const motion=machineCutTimeMotion(machine)
  // F18 (Architect 11-12): a scallop target is read on at least 4 cells per
  // stepover; two cells cannot resolve the ridge between neighbouring passes.
  const scallopStepover=scallopTargetStepoverMm(op,tool,input.family)
  const field=ZDexelField.fromBox(stockBounds,scallopStepover===null?input.cellMm:Math.min(input.cellMm,scallopStepover/4),2_000_000)
  if(field.warnings.length)throw new Error(field.warnings.join('; '))
  for(const earlier of input.prior??[]) {
    const cutter=cutterForReplay(earlier.tool),moves=sampleArcMovesForLinearConsumers(earlier.moves,{maxChordMm:.25,maxAngleDeg:2,maxSegmentsPerArc:65536})
    for(let i=1;i<moves.length;i++) {
      const a=moves[i-1],b=moves[i]
      if(!isReplayTravel(b))replayRemove(field,{x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z},cutter)
    }
  }
  const min:[number,number,number]=[Infinity,Infinity,Infinity],max:[number,number,number]=[-Infinity,-Infinity,-Infinity]
  for(let i=0;i<positions.length;i++){min[i%3]=Math.min(min[i%3],positions[i]);max[i%3]=Math.max(max[i%3],positions[i])}
  const kernel=new BvhKernel()
  const mesh=positions.length?kernel.uploadMesh({positions,indices:Uint32Array.from({length:positions.length/3},(_,i)=>i),bounds:{min,max},source:'fixture'}):null
  const point=kernel.makeCutter({kind:'flat',diameter:.00001})
  try {
    const tops=mesh?await kernel.dropGrid(mesh,point,{x0:field.centerX(0),y0:field.centerY(0),nx:field.nx,ny:field.ny,dx:field.cell,dy:field.cell,zSeed:stockBounds.minZ}):field.top
    const model=ZDexelField.fromColumnTops(field,tops,stockBounds.minZ)
    const params=op.params as Record<string,unknown>
    const feeds=resolveFeedrates(tool,op.feedrateOverride,machine.rapidRate)
    const radius=tool.diameter/2
    const stepover=typeof params.scallopHeight==='number'
      ?2*Math.sqrt(Math.max(0,radius**2-(radius-params.scallopHeight)**2))
      :qualityStepoverMm(op,tool,input.family)
    const requestedScallop=typeof params.scallopHeight==='number'?params.scallopHeight
      :tool.type==='ball_end_mill'&&typeof params.stepover==='number'?tool.diameter/2-Math.sqrt(Math.max(0,(tool.diameter/2)**2-(stepover/2)**2)):null
    const geometrySha256=await digest(new Uint8Array(positions.buffer,positions.byteOffset,positions.byteLength))
    const modelSha256=await digest(new Uint8Array(model.top.buffer))
    const radialLimitMm=qualityRadialLimit(op,tool,input.family)
    const basePolicy=input.family==='chamfer'?'authored-chamfer-grid':input.family==='vcarve'?'authored-vcarve-grid':input.family==='contour_2d'?'authored-profile-floor-grid':input.authoredProfile?'authored-selected-regions-floor-grid':['adaptive_clearing_2d','pocket_2d'].includes(input.family)?'selected-mesh-with-authored-profile-removal':'selected-mesh-with-operation-scope'
    const targetPolicy=basePolicy+(input.targetSetup?':setup-held-parts':'')
    const safetyMesh=input.partSafetyMesh??{positions,indices:Uint32Array.from({length:positions.length/3},(_,i)=>i)}
    const safetyGeometry=input.partSafetyMesh?{
      source:'step-measurement-mesh',deflectionMm:input.partSafetyMesh.deflectionMm,
      positionsSha256:await digest(new Uint8Array(safetyMesh.positions.buffer,safetyMesh.positions.byteOffset,safetyMesh.positions.byteLength)),
      indicesSha256:await digest(new Uint8Array(safetyMesh.indices.buffer,safetyMesh.indices.byteOffset,safetyMesh.indices.byteLength)),
    }:null
    const context={...(safetyGeometry?{safetyGeometry}:{}),targetPolicy,fixture:input.fixture,family:input.family,geometrySha256,modelSha256,stockBounds,
      ...(input.targetSetup?{targetSetup:input.targetSetup}:{}),
      // Scored on the stock earlier operations leave: a raw-block capture never compares with it.
      ...(input.prior?.length?{incomingStock:input.prior.map(p=>({tool:p.tool.type,diameter:p.tool.diameter,
        ...(p.tool.type==='bull_nose'?{cornerRadius:p.tool.cornerRadius}:{})}))}:{}),
      recipe:stable({type:op.type,params:op.params,passes:op.passes,heights:op.heights,linking:op.linking,
        feedrateOverride:op.feedrateOverride,geometrySelections:op.geometrySelections}),
      cutter:{type:tool.type,diameter:tool.diameter,angleFromAxisDeg:tool.angleFromAxisDeg,tipDiameter:tool.tipDiameter,
        ...(tool.type==='bull_nose'?{cornerRadius:tool.cornerRadius}:{}),
        fluteLength:tool.fluteLength,shankDiameter:tool.shankDiameter,overallLength:tool.overallLength,lengthBelowHolder:tool.lengthBelowHolder},
      holder:input.holder??null,workholding:input.workholding?await Promise.all(input.workholding.map(async c=>({originX:c.originX,originY:c.originY,cell:c.cell,nx:c.nx,ny:c.ny,spanStart:await digest(new Uint8Array(c.spanStart.buffer)),spanZ:await digest(new Uint8Array(c.spanZ.buffer))}))):null,
      radialLimitMm,radialLimitSource:input.family.startsWith('adaptive')?'strategy-ceiling':input.family==='face'?'requested-stepover':'library-reference',
      requestedStepoverMm:stepover,feeds,motion,rapidRate:machine.rapidRate}
    const {radialLeaveMm,axialLeaveMm}=qualityFinalAllowances(op,input.family)
    const referencePartSafety=mesh?await measurePartSafety(kernel,mesh,cutterForReplay(tool),op.toolpathMoves,
      Math.min(.25,input.cellMm),min[2]-1000,radialLeaveMm,axialLeaveMm,stockBounds.maxZ):undefined
    // WO-0: the reported gouge is the exact dip (ball centre to triangle),
    // not the height grid and not a vertical drop near walls. Other cutters
    // keep the kernel drop check until they get their own exact form.
    const replayCutter=cutterForReplay(tool)
    const tolerance=typeof params.tolerance==='number'&&params.tolerance>0?params.tolerance:null
    const exact=positions.length&&replayCutter.kind==='ball'
      ?measureExactBallGouge(safetyMesh,replayCutter.diameter,op.toolpathMoves,{stepMm:.05})
      :null
    // T1/T3: compare a normal distance with the machining tolerance. A
    // vertical drop can report millimetres for a sub-tolerance wall skim.
    // Keep that drop as a labelled reference, never as the contact verdict.
    const allowanceExact=exact&&(radialLeaveMm||axialLeaveMm)
      ?measureExactBallGouge(safetyMesh,
        replayCutter.diameter+2*radialLeaveMm,op.toolpathMoves.map(m=>({...m,z:m.z-axialLeaveMm})),{stepMm:.05})
      :exact
    const partSafety=exact&&allowanceExact?{
      partContactMoves:exact.movesOverThreshold,maxGougeMm:exact.maxGougeMm,
      allowanceViolationMm:allowanceExact.maxGougeMm>allowanceExact.thresholdMm?allowanceExact.maxGougeMm:0,
    }:referencePartSafety
    let target=model,removalTarget=model,removalMask:Uint8Array|undefined,removalScopeVerified=false,gapModel:ZDexelField|undefined
    const floorByLoop=Object.fromEntries((op.resolvedHeightPlan?.machining.featureEndpoints??[]).map(e=>[e.feature.stableId,e.cutterCenterEnd.machineMm]))
    const floor=op.resolvedHeightPlan?.machining.cutterCenterEnd?.machineMm??op.resolvedHeights?.machine.bottom??Object.values(floorByLoop)[0]
    const profileFamilies=['adaptive_clearing_2d','pocket_2d','bore','drill','face','contour_2d']
    if(profileFamilies.includes(input.family)&&input.targetLoops?.length&&floor!==undefined) {
      const mode=input.family==='contour_2d'?String(params.side):['bore','drill','face'].includes(input.family)||input.family==='adaptive_clearing_2d'&&!input.authoredProfile?'inner':'pocket'
      if(!['inner','outer','pocket'].includes(mode))throw new Error('Profile target requires an authored cut side')
      const intent=profileQualityTarget(field,input.targetLoops,floor,mode as 'inner'|'outer'|'pocket',{floorByLoop,radialLeaveMm,bandWidthMm:input.family==='contour_2d'?tool.diameter:undefined,
        // T4: clearing owes only what a round cutter can reach (no sharp-corner cusps),
        // within the operation's own authored tolerance.
        ...(['adaptive_clearing_2d','pocket_2d'].includes(input.family)?{toolRadiusMm:tool.diameter/2,reachToleranceMm:tolerance??0}:{})})
      removalTarget=intent.target;removalMask=intent.mask
      // A contour authorizes a profile cut, not clearing all surrounding stock.
      removalScopeVerified=input.family!=='contour_2d'&&input.family!=='drill'
      if(input.authoredProfile){target=intent.target;gapModel=intent.gapTarget}
      else if(['adaptive_clearing_2d','pocket_2d'].includes(input.family)) {
        // A selected 2D profile authors removal to its resolved floor, even
        // when the chains came from a mesh. Protect the source solid minus
        // that volume: unselected material and the authored floor still stay.
        // Do not use the residual mask, which excludes deliberate wall leave.
        target=model.clone()
        for(let c=0;c<target.top.length;c++)target.top[c]=Math.min(model.top[c],intent.target.top[c])
      }
      else if(input.family==='contour_2d') {
        target=model.clone()
        for(let c=0;c<target.top.length;c++)if(intent.mask[c])target.top[c]=Math.max(target.bottom[c],Math.min(target.top[c],floor))
      }
    } else if(input.authoredProfile&&input.family!=='vcarve')throw new Error('Authored removal target needs selected profiles and a resolved floor')
    else {
      // A mesh operation owns this part's footprint, never the other parts in its
      // stock. A bounded cut owes no removal below its authored cutter end.
      removalTarget=model.clone();removalMask=new Uint8Array(model.top.length)
      for(let c=0;c<model.top.length;c++)if(model.top[c]>model.bottom[c]) {
        removalMask[c]=1
        if(floor!==undefined)removalTarget.top[c]=Math.max(model.top[c],floor)
      }
    }
    if(input.family==='chamfer') {
      const top=op.resolvedHeightPlan?.machining.physicalTarget?.machineMm??max[2]
      const sides=(params.loopSides??{}) as Record<string,'inner'|'outer'>
      target=chamferQualityTarget(model,input.targetLoops??[],top,Number(params.chamferWidth),tool.angleFromAxisDeg??45,sides)
      removalTarget=chamferQualityTarget(field,input.targetLoops??[],top,Number(params.chamferWidth),tool.angleFromAxisDeg??45,sides)
      removalMask=Uint8Array.from(field.top,(z,c)=>Number(removalTarget.top[c]<z-1e-6))
    }
    if(input.family==='vcarve'&&params.role!=='flat_clearing') {
      // Authored V-carve intent from the selected outlines and the bit, independent of emitted motion.
      const top=op.resolvedHeightPlan?.machining.physicalTarget?.machineMm??stockBounds.maxZ
      const geom=vbitGeometry(tool)
      const maxDepth=Math.min(effectiveMaxDepth(geom,typeof params.flatDepthMm==='number'?params.flatDepthMm:undefined,tool.name),
        floor!==undefined?Math.max(0,top-floor):Infinity)
      const clearsFlats=(params.flatClearing as {mode?:string}|undefined)?.mode!=='none'
      const allowance=typeof params.allowanceMm==='number'?params.allowanceMm:0
      const intent=vcarveQualityTarget(model,input.targetLoops??[],top,maxDepth,geom.tanHalf,geom.tipRadius,allowance,clearsFlats)
      const removal=vcarveQualityTarget(field,input.targetLoops??[],top,maxDepth,geom.tanHalf,geom.tipRadius,allowance,clearsFlats)
      target=intent.target;removalTarget=removal.target;removalMask=removal.mask;removalScopeVerified=true
    }
    // OP-THREAD: an internal thread is judged against its designed major diameter,
    // not the drilled bore it cuts into. External threads keep the drop check.
    if(input.family==='thread_mill'&&params.threadKind!=='external'&&input.targetLoops?.length&&floor!==undefined&&Number(params.majorDiameter)>0)
      target=threadQualityTarget(model,input.targetLoops,Number(params.majorDiameter)/2,floor)
    const normalWidth=['adaptive_clearing_2d','pocket_2d','adaptive_3d','face'].includes(input.family)?stepover:undefined
    // Spec FD9/FD10: the operation's spindle speed (its override, else the tool's) and flute count.
    const rpm=op.feedrateOverride?.enabled?op.feedrateOverride.rpm:tool.feedsAndSpeeds?.default?.rpm
    // Spec T2 chipload: the programmed feed per tooth is the operation's cutting feed over rpm x flutes.
    const chip=rpm&&tool.numberOfFlutes>0?{rpm,flutes:tool.numberOfFlutes,programmedFzMm:feeds.feedRate>0?feeds.feedRate/(rpm*tool.numberOfFlutes):undefined}:undefined
    const score=scoreToolpath({chip,removalTarget,removalMask,removalScopeVerified,gapModel,normalCutWidthMm:normalWidth,normalCutFeedMmMin:feeds.feedRate,family:input.family,hasTabs:params.tabs===true,holder:input.holder,workholding:input.workholding,generateTimeMs:input.generateTimeMs,
      feedHeightMm:op.resolvedHeightPlan?.safety.feed.machineMm??op.resolvedHeights?.machine.feed,
      partSafety:target===model?partSafety:undefined,
      exactGouge:exact&&target===model?{maxGougeMm:exact.maxGougeMm,method:exact.method,stepMm:exact.stepMm,toleranceMm:tolerance}:undefined,moves:op.toolpathMoves,stock:field,model:target,tool,context:{...context,normalCutWidthMm:normalWidth??null,normalCutFeedMmMin:feeds.feedRate,finalAllowances:{radialLeaveMm,axialLeaveMm},floorMm:floor??null,floorByLoop:stable(floorByLoop),removalScopeVerified,removalTargetSha256:await digest(new Uint8Array(removalTarget.top.buffer)),removalMaskSha256:removalMask?await digest(removalMask):null,targetModelSha256:await digest(new Uint8Array(target.top.buffer)),...(gapModel?{sideGapTargetSha256:await digest(new Uint8Array(gapModel.top.buffer))}:{})},finishedPart:target!==model?undefined:safetyMesh,
      engagementLimitApplies:['adaptive_clearing_2d','adaptive_3d','face'].includes(input.family),
      helixEntryRules:qualityHelixEntryRules(op,tool,input.family),
      radialLimitMm,requestedStepoverMm:stepover,requestedScallopMm:requestedScallop,
      // F18 (Architect 11-12): Parallel holds its scallop on slopes a raster can
      // hold (the steep/shallow default split); steeper walls are reported apart.
      ...(input.family==='parallel_3d'?{scallopSlopeLimitDeg:DEFAULT_STEEP_SHALLOW3D_PARAMS.thresholdDeg}:{}),
      ...((input.family==='parallel_3d'||input.family==='steep_shallow_3d')&&typeof params.angleDeg==='number'?{passDirectionDeg:params.angleDeg}:{}),
      ...(typeof params.tolerance==='number'&&params.tolerance>0?{chordToleranceMm:params.tolerance}:{}),
      radialLeaveMm,axialLeaveMm,
      motion,rapidRate:machine.rapidRate,fastTraverseRate:feeds.fastTraverseRate,finishRate:feeds.finishRate,
      floorHopMm:resolveFloorHopMm(op.linking),
      retractZ:op.resolvedHeightPlan?.safety.retract.machineMm??op.resolvedHeights?.machine.retract,
      retainPerMove:input.retainPerMove})
    return {...score,referencePartSafety:referencePartSafety??null,...(exact?{exactGouge:exact}:{}),targetPolicy}
  } finally {kernel.releaseCutter(point);if(mesh)kernel.releaseMesh(mesh)}
}

/** Capture boundary for the spec table: failed/unsupported measurements retain
 * a row for every rule, instead of silently dropping the operation. */
export async function captureToolpathSpec(input: CaptureInput) {
  try {
    const score=await captureToolpathQuality(input)
    return {status:'measured' as const,score,rules:score.rules}
  } catch(error) {
    const {unverifiedSpecRules}=await import('./toolpathQuality')
    const reason=error instanceof Error?error.message:String(error)
    const rules=unverifiedSpecRules(reason)
    rules.find(r=>r.id==='F1')!.numbers={cycleTimeMs:null,publishedEstimateMs:input.operation.estimatedCutTimeMs??null}
    rules.find(r=>r.id==='F5')!.numbers={generateTimeMs:input.generateTimeMs??null}
    return {status:'unverified' as const,reason,rules}
  }
}
