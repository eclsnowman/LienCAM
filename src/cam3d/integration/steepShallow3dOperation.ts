import { irToToolpathMoves } from '../ir/toToolpathMoves';
import { resolveFeedrates } from '../../lib/cam/feedrates';
import { remainingAfterProgram, linkFinishProgram, type RasterLinkContext } from '../../lib/cam/operationManifest';
import type { SteepShallow3dParams } from '../../kernel/parameterTypes';
export type { SteepShallow3dParams } from '../../kernel/parameterTypes';
export { DEFAULT_STEEP_SHALLOW3D_PARAMS } from '../../kernel/parameterDefaults';
import { DEFAULT_STEEP_SHALLOW3D_PARAMS } from '../../kernel/parameterDefaults';
export { readSteepShallow3dParams } from '../../kernel/schema';
// cam3d integration (L6 bridge): one finish operation composed from the live
// waterline (steep) and parallel (shallow) operation adapters. No strategy or
// linker is copied here: each half keeps its existing worker and path builder.

import type { IrMoveRole } from '../ir/types';
import type { ToolpathMove } from '../../types';
import {
  computeParallel3dMoves,
  cutterRadius,
  resolveFaceScopedBoundary,
  type ComputeParallel3dArgs,
  type Parallel3dParams,
} from './parallel3dOperation';
import { toolToCutterSpec } from './cutterSpec';
import {
  computeWaterline3dMoves,
  type WaterlineParams,
} from './waterline3dOperation';
import { computeScallop3dMoves } from './scallop3dOperation';
import type { Scallop3dParams } from '../../kernel/parameterTypes';

/**
 * F1c (Fable ruling 11-19, (c); Architect board #25): a Scallop operation runs as Steep and
 * Shallow. The Scallop rings finish every surface they reach, as main Scallop does, and Waterline
 * finishes only the side wall they leave standing, its step down the side spacing that leaves the
 * same cusp on a vertical side, 2 sqrt(h (2r - h)), as the rings leave on the top.
 */
export function scallopAsSteepShallowParams(params: Scallop3dParams, cutterRadiusMm: number): SteepShallow3dParams {
  const h = Math.min(params.scallopHeight, cutterRadiusMm);
  return {
    ...DEFAULT_STEEP_SHALLOW3D_PARAMS,
    direction: params.direction,
    stepdown: 2 * Math.sqrt(h * (2 * cutterRadiusMm - h)),
    tolerance: params.tolerance,
    stockToLeave: params.stockToLeave,
    useStockBoundary: params.useStockBoundary,
    finishDepth: params.finishDepth,
    shallowStrategy: 'scallop',
    scallopHeight: params.scallopHeight,
  };
}

/** Total angular overlap around the threshold, preventing a witness band. */
export const STEEP_SHALLOW_OVERLAP_DEG = 2;

export interface ComputeSteepShallow3dArgs
  extends Omit<ComputeParallel3dArgs, 'params' | 'onProgress' | 'linkingReady'> {
  params: SteepShallow3dParams;
  onProgress?: (fraction: number) => void;
}

type FinishResult = {
  moves: ToolpathMove[];
  remainingStock?: RasterLinkContext['remaining'];
  computeTimeMs: number;
  supportedTransition?: boolean;
  /** WO-1540: operator notices for the app console. */
  notices?: string[];
};

/** Put this composer's own notices ahead of a half's. */
function withNotices(own: readonly string[], result: FinishResult): FinishResult {
  const notices = [...own, ...(result.notices ?? [])];
  return notices.length > 0 ? { ...result, notices } : result;
}

function isEmptyHalf(error: unknown, family: 'waterline_3d' | 'parallel_3d' | 'scallop_3d'): boolean {
  if (!(error instanceof Error)) return false;
  if (error.message.startsWith(`${family} produced no toolpath moves.`)) return true;
  // F1c (c): a shallow Scallop half with every contact cell steep has no field to contour.
  if (family === 'scallop_3d') return /has no part surface under it|produced no scallop contours/.test(error.message);
  // F1c: a part with no side over the split angle leaves the steep half no loop at all.
  return family === 'waterline_3d' && /every waterline loop was removed by the steep-areas-only angle/.test(error.message);
}

/**
 * Finish steep walls first, then shallow floors. Intermediate thresholds use a
 * one-degree overlap on each side (two degrees total); both strategies therefore
 * own the transition instead of leaving an angular witness strip. Threshold 0
 * and 90 bypass composition so their moves exactly match the corresponding
 * standalone operation.
 */
export async function computeSteepShallow3dMoves(
  args: ComputeSteepShallow3dArgs,
): Promise<FinishResult> {
  const startedAt = performance.now();
  const { params } = args;
  // WO-1223: the face scope is resolved ONCE, here, and the halves receive the
  // finished containment. Both halves would otherwise resolve the identical
  // scope from the identical mesh and cutter (`toolToCutterSpec(args.tool)` in
  // each), which is not merely wasted work: the no-faceIds fallback and the
  // FaceScopeError refusal would each be reported TWICE for one operation the
  // operator ran once. Resolving up here also means the steep and shallow
  // regions cannot disagree about where the pass is allowed to cut, and the
  // console line names the operation the operator actually started.
  const ownNotices: string[] = [];
  const boundary = await resolveFaceScopedBoundary({
    partMesh: args.partMesh,
    faceScope: args.faceScope,
    boundary: args.boundary,
    cutterRadius: cutterRadius(toolToCutterSpec(args.tool)),
    operationLabel: 'Steep and Shallow',
    onNotice: message => { ownNotices.push(message); },
  });
  const shared = {
    contactFamily: 'steep_shallow_3d' as const,
    linking: args.linking,
    partMesh: args.partMesh,
    tool: args.tool,
    ...(Object.prototype.hasOwnProperty.call(args, 'feedrateOverride')
      ? { feedrateOverride: args.feedrateOverride }
      : {}),
    resolvedHeights: args.resolvedHeights,
    boundary,
    // Already applied above. A half that resolved it again would rebuild the
    // identical region and re-report the identical fallback or refusal.
    faceScope: undefined,
    // WO-1271: say what the halves are getting. resolveFaceScopedBoundary
    // returns the caller's own reference when no scope applied, so a new
    // reference IS the inset selection region -- an edge the shallow half's
    // stock-edge overrun must never cross. Otherwise pass the caller's vouch
    // through unchanged.
    boundaryKind: boundary === args.boundary ? args.boundaryKind : 'selection',
    client: args.client,
    signal: args.signal,
  };
  const waterlineParams: WaterlineParams = {
    stepdown: params.stepdown,
    tolerance: params.tolerance,
    stockToLeave: params.stockToLeave,
    minSlopeDeg: 0,
    flatAreaDetection: true,
    order: 'region',
    direction: 'climb',
    useStockBoundary: params.useStockBoundary,
    finishDepth: params.finishDepth,
  };
  const parallelParams: Parallel3dParams = {
    direction: params.direction,
    stepover: params.stepover,
    angleDeg: params.angleDeg,
    tolerance: params.tolerance,
    surfaceStockToLeave: params.stockToLeave,
    useStockBoundary: params.useStockBoundary,
    finishDepth: params.finishDepth,
  };

  if (params.thresholdDeg === 0) {
    return withNotices(ownNotices, await computeWaterline3dMoves({
      ...shared,
      params: waterlineParams,
      onProgress: args.onProgress,
    }));
  }
  // F1c (Fable ruling 11-19, (c)): the shallow half may be constant-scallop rings instead of the raster.
  const scallopShallow = params.shallowStrategy === 'scallop';
  const shallowFamily = scallopShallow ? 'scallop_3d' as const : 'parallel_3d' as const;
  const scallopParams: Scallop3dParams = {
    scallopHeight: params.scallopHeight ?? 0.01,
    tolerance: params.tolerance,
    stockToLeave: params.stockToLeave,
    useStockBoundary: params.useStockBoundary,
    finishDepth: params.finishDepth,
    direction: params.direction === 'conventional' ? 'conventional' : 'climb',
  };
  // Preserve the outside-wall/through-opening scope and the original depth
  // floor: only a composed half with those walls in scope may omit a collar.
  const outsideInBoundary = shared.boundary !== undefined && shared.boundaryKind !== 'selection'
    && params.useStockBoundary === true;
  const shallowHalf = (linking: RasterLinkContext | undefined,
    onProgress?: (fraction: number) => void): Promise<FinishResult> => scallopShallow
    // BETA-PLAN S8a: a feeds-only Generate reuses the worker's kept Scallop path stage.
    ? computeScallop3dMoves({ ...shared, linking, params: scallopParams, onProgress,
      ...(params.thresholdDeg !== 90 && outsideInBoundary ? { wallRestTransition: true } : {}),
      ...(args.pathStageSlot !== undefined ? { pathStageSlot: args.pathStageSlot } : {}) })
    : computeParallel3dMoves({ ...shared, linking, params: parallelParams, onProgress });

  if (params.thresholdDeg === 90 && scallopShallow) {
    return withNotices(ownNotices, await shallowHalf(args.linking, args.onProgress));
  }
  if (params.thresholdDeg === 90) {
    return withNotices(ownNotices, await computeParallel3dMoves({
      ...shared,
      params: parallelParams,
      onProgress: args.onProgress,
    }));
  }

  const halfOverlap = STEEP_SHALLOW_OVERLAP_DEG / 2;
  waterlineParams.minSlopeDeg = Math.max(0, params.thresholdDeg - halfOverlap);
  // F1c (Architect 11-19): Scallop cuts the floors; flat-face levels would cut them twice.
  if (scallopShallow) waterlineParams.flatAreaDetection = false;
  parallelParams.maxSlopeDeg = Math.min(90, params.thresholdDeg + halfOverlap);

  const asIr = (moves: readonly ToolpathMove[]) => moves.map(m => ({
    x:m.x,y:m.y,z:m.z,f:m.feed,t:m.type==='rapid' ? 'rapid' as const : 'feed' as const,role:m.role as IrMoveRole | undefined,
  }));
  const advanceStock=(result:FinishResult|undefined)=>args.linking && result?.remainingStock
    ? {...args.linking,remaining:result.remainingStock}
    : remainingAfterProgram(args.linking,asIr(result?.moves ?? []),toolToCutterSpec(args.tool));
  let steep:FinishResult|undefined,shallow:FinishResult|undefined,afterSteep:RasterLinkContext|undefined,
    afterShallow:RasterLinkContext|undefined;
  // The deferred overlap is the raster's (linkingReady); a Scallop shallow half runs first (board #25).
  if(args.client.supportsDeferredLinking && !scallopShallow) {
    const controller=new AbortController();
    const abort=()=>controller.abort();
    if(args.signal?.aborted)abort();else args.signal?.addEventListener('abort',abort,{once:true});
    let resolveStock!:(context:RasterLinkContext|undefined)=>void,rejectStock!:(error:unknown)=>void;
    const stockReady=new Promise<RasterLinkContext|undefined>((resolve,reject)=>{resolveStock=resolve;rejectStock=reject;});
    void stockReady.catch(()=>{});
    let resolvePosted!:()=>void;
    const posted=new Promise<void>(resolve=>{resolvePosted=resolve;});
    let failed=false,primaryError:unknown;
    const fail=(error:unknown)=>{
      if(!failed){failed=true;primaryError=error;}
      rejectStock(primaryError);controller.abort();
    };
    const fractions=[0,0];
    const progress=(half:number)=>args.onProgress ? (fraction:number)=>{
      fractions[half]=Math.max(fractions[half],fraction);
      args.onProgress!(Math.min(.99,(fractions[0]+fractions[1])/2));
    } : undefined;
    type Outcome={result:FinishResult}|{error:unknown};
    // Post Waterline FIRST: its OCL workers then run while this same geometry
    // worker computes shallow probes. Linking still consumes the original
    // completed steep snapshot, at the original pre-link boundary.
    const steepTask:Promise<Outcome>=computeWaterline3dMoves({...shared,signal:controller.signal,
      captureLinkStock:true,params:waterlineParams,onProgress:progress(0),onDispatched:resolvePosted,
    }).then(result=>{resolvePosted();return {result};},error=>{
      if(!isEmptyHalf(error,'waterline_3d'))fail(error);
      resolvePosted();return {error};
    });
    let shallowTask:Promise<Outcome>|undefined;
    try {
      await posted;
      if(failed)throw primaryError;
      shallowTask=computeParallel3dMoves({...shared,linking:undefined,linkingReady:stockReady,
        signal:controller.signal,params:parallelParams,onProgress:progress(1),
      }).then(result=>({result}),error=>{
        if(!isEmptyHalf(error,'parallel_3d'))fail(error);
        return {error};
      });
      const first=await steepTask;
      if('error' in first) {
        if(!isEmptyHalf(first.error,'waterline_3d'))throw first.error;
        progress(0)?.(1);
      } else steep=first.result;
      afterSteep=advanceStock(steep);
      resolveStock(afterSteep);
      const second=await shallowTask;
      if('error' in second) {
        if(!isEmptyHalf(second.error,'parallel_3d'))throw second.error;
        progress(1)?.(1);
      } else shallow=second.result;
    } catch(error) {
      fail(error);
      await steepTask;
      if(shallowTask)await shallowTask;
      throw primaryError;
    } finally {
      args.signal?.removeEventListener('abort',abort);controller.abort();
    }
  } else if (scallopShallow) {
    // F1c (Architect, board #25): ONE steep mask, built here and handed to both halves. The rings
    // go first, on the operation's own stock and with no slope limit: they are main's Scallop, so
    // the mask they are handed is empty. The mask is what they leave: the Waterline half gets that
    // stock and cuts only its passes that meet it (strategies/waterline/wallRest.ts). Where the
    // rings finish the wall there is no Waterline piece, and the op is main's Scallop.
    const half=(fraction:number)=>args.onProgress ? (f:number)=>args.onProgress!(fraction+f*.5) : undefined;
    try {
      shallow=await shallowHalf(args.linking,half(0));
    } catch(error) {if(!isEmptyHalf(error,'scallop_3d'))throw error;}
    afterShallow=advanceStock(shallow);
    try {
      // The owner's Scallop card (11-20): the Waterline half finishes only walls inside the op's
      // boundary. A part-shaped boundary (auto, or a face selection) leaves the walls with no part
      // under the cutter (the outside wall, an opening through the part) to Contour; the stock
      // boundary (Use Stock Boundary, the only boundary the store hands a Scallop op) reaches
      // past the part and takes them in. The rings keep main's
      // boundary handling: no stock vouch, so no stock-edge overrun.
      // The depth floor stays main's (Architect 11-20): with the outside out of the boundary the
      // Waterline half goes no lower than the rings do (the part's floor less the cutter's roll
      // over its edge). Below that, inside a through-hole, a level would cut a ring around the
      // rough's skin and leave its middle loose.
      let floorZ = Infinity;
      for (const move of shallow?.moves ?? []) if (move.type !== 'rapid' && move.role === 'cut') floorZ = Math.min(floorZ, move.z);
      const resolvedHeights = outsideInBoundary || !Number.isFinite(floorZ) || floorZ <= args.resolvedHeights.bottomZ
        ? args.resolvedHeights : { ...args.resolvedHeights, bottomZ: floorZ };
      if (resolvedHeights.bottomZ < resolvedHeights.topZ) steep=await computeWaterline3dMoves({...shared,resolvedHeights,linking:afterShallow,captureLinkStock:true,
        // P1-F2: machining tolerance is a contact budget, not permission to
        // dismiss a ridge above the authored finish target at the hand-off.
        cutsRestOnly:true,restDepthMm:scallopParams.scallopHeight+(shallow?.supportedTransition ? 0 : params.tolerance),
        ...(outsideInBoundary ? {} : { overPartOnly: true }),
        params:waterlineParams,onProgress:half(.5)});
    } catch(error) {if(!isEmptyHalf(error,'waterline_3d'))throw error;}
  } else {
    // Older/injected clients keep the existing serial contract.
    try {
      steep=await computeWaterline3dMoves({...shared,captureLinkStock:true,params:waterlineParams,
        onProgress:args.onProgress ? fraction=>args.onProgress!(fraction*.5) : undefined});
    } catch(error) {if(!isEmptyHalf(error,'waterline_3d'))throw error;}
    afterSteep=advanceStock(steep);
    try {
      shallow=await shallowHalf(afterSteep,
        args.onProgress ? fraction=>args.onProgress!(.5+fraction*.5) : undefined);
    } catch(error) {if(!isEmptyHalf(error,shallowFamily))throw error;}
  }

  if (!steep && !shallow) {
    throw new Error('steep_shallow_3d produced no toolpath moves; both finish regions were empty.');
  }
  // The rings run first under Scallop (board #25); the raster runs after Waterline.
  const [first, second, afterFirst] = scallopShallow
    ? [shallow, steep, afterShallow] as const : [steep, shallow, afterSteep] as const;
  let moves = [...(first?.moves ?? []), ...(second?.moves ?? [])];
  if (first && second && afterFirst && first.moves.length >= 2) {
    // Price the actual boundary from the last cut of the first half, before either half's
    // preselected retract. Only the second half's entry prefix is reconsidered; all
    // cutting vertices and already-proved internal links stay intact.
    const firstCut = second.moves.findIndex(m => m.role === 'cut');
    if (firstCut > 0) {
      const last = first.moves.at(-1)!;
      const previous = first.moves[first.moves.length - 2];
      const endsWithLift = last.type === 'rapid' && last.x === previous.x && last.y === previous.y && last.z >= previous.z;
      const keepFirst = first.moves.length - (endsWithLift ? 1 : 0);
      const departure = first.moves[keepFirst - 1];
      const prefix = linkFinishProgram([
        ...asIr([departure]), ...asIr(second.moves.slice(0, firstCut + 1)),
      ], { ...args.resolvedHeights, materialTopZ: args.resolvedHeights.stockTopZ },
      toolToCutterSpec(args.tool), afterFirst, undefined, message => { ownNotices.push(message); });
      const joined = irToToolpathMoves({moves:prefix,meta:{strategyId:'finish-join',cutterId:args.tool.id}},
        resolveFeedrates(args.tool,args.feedrateOverride)).slice(1);
      // Preserve every original cut field as well as its directed segment.
      joined[joined.length - 1] = second.moves[firstCut];
      moves = [...first.moves.slice(0,keepFirst), ...joined, ...second.moves.slice(firstCut+1)];
    }
  }
  args.onProgress?.(1);
  return withNotices([...ownNotices, ...(steep?.notices ?? [])], {
    moves,
    computeTimeMs: performance.now() - startedAt,
    ...(shallow?.notices ? { notices: shallow.notices } : {}),
  });
}
