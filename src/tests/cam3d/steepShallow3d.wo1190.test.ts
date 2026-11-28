import { describe, expect, it } from 'vitest';
import { hemisphereOnSlab } from '../../cam3d/fixtures';
import { type ToolpathIR } from '../../cam3d/ir/types';
import { BvhKernel } from '../../cam3d/kernel/bvhKernel';
import type { PartMesh } from '../../cam3d/kernel/types';
import {
  parallelFinish,
  cutterContactPoint,
  splitParallelPassByMaxSlope,
  type ParallelFinishInput,
} from '../../cam3d/strategies/parallel';
import type { Cam3dClient, ParallelFinishClientInput } from '../../cam3d/worker/client';
import type { WaterlineClientInput } from '../../cam3d/worker/client';
import type { Tool, ToolpathMove } from '../../types';
import { defaultHeightIntent } from '../../lib/cam/heightIntent';
import {
  buildSteepShallow3dEvidenceContext,
  buildSteepShallow3dSmartIntent,
  resolveSteepShallow3dSmartHeights,
  steepShallow3dHeightDraftFromIntent,
} from '../../lib/cam/smartHeights';
import {
  computeSteepShallow3dMoves,
  DEFAULT_STEEP_SHALLOW3D_PARAMS,
  readSteepShallow3dParams,
  STEEP_SHALLOW_OVERLAP_DEG,
} from '../../cam3d/integration/steepShallow3dOperation';

const TOOL: Tool = {
  id: 'ball-4', name: '4 mm ball', type: 'ball_end_mill', diameter: 4,
  fluteLength: 12, shankDiameter: 4, overallLength: 40, numberOfFlutes: 2,
  material: 'carbide', coating: 'none', notes: '',
  feedsAndSpeeds: { default: { rpm: 12000, feedRate: 800, plungeRate: 250, depthOfCut: 1, stepover: 0.5 } },
} as unknown as Tool;

const PART: PartMesh = {
  positions: new Float32Array(),
  indices: new Uint32Array(),
  bounds: { min: [0, 0, 0], max: [10, 10, 4] },
  source: 'fixture',
};
const HEIGHTS = { clearanceZ: 10, retractZ: 8, feedZ: 6, topZ: 4, bottomZ: 0 };

function waterlineIr(): ToolpathIR {
  return {
    moves: [
      { t: 'rapid', x: 0, y: 0, z: 10, role: 'rapid' },
      { t: 'rapid', x: 0, y: 0, z: 0, role: 'rapid' },
      { t: 'feed', x: 0, y: 1, z: 0, role: 'cut' },
      { t: 'feed', x: 0, y: 2, z: 0, role: 'cut' },
      { t: 'rapid', x: 0, y: 2, z: 10, role: 'rapid' },
    ],
    meta: { strategyId: 'waterline', cutterId: 'ball-d4' },
  };
}

function parallelIr(): ToolpathIR {
  return {
    moves: [
      { t: 'rapid', x: 0, y: 0, z: 10, role: 'rapid' },
      { t: 'rapid', x: 0, y: 0, z: 0, role: 'rapid' },
      { t: 'feed', x: 1, y: 0, z: 0.2, role: 'cut' },
      { t: 'feed', x: 2, y: 0, z: 0.4, role: 'cut' },
      { t: 'rapid', x: 2, y: 0, z: 10, role: 'rapid' },
    ],
    meta: { strategyId: 'parallel_finish', cutterId: 'ball-d4' },
  };
}

function recordingClient(calls: Array<{ family: string; input: unknown }>): Cam3dClient {
  return {
    async generateWaterline(input: WaterlineClientInput): Promise<ToolpathIR> {
      calls.push({ family: 'waterline', input });
      return waterlineIr();
    },
    async generateParallelFinish(input: ParallelFinishClientInput): Promise<ToolpathIR> {
      calls.push({ family: 'parallel', input });
      return parallelIr();
    },
  } as unknown as Cam3dClient;
}

function distanceToSegment(point: [number, number, number], a: ToolpathMove, b: ToolpathMove): number {
  const ab = [b.x - a.x, b.y - a.y, b.z - a.z] as const;
  const ap = [point[0] - a.x, point[1] - a.y, point[2] - a.z] as const;
  const denom = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
  const t = denom === 0 ? 0 : Math.max(0, Math.min(1,
    (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / denom,
  ));
  return Math.hypot(
    point[0] - (a.x + t * ab[0]),
    point[1] - (a.y + t * ab[1]),
    point[2] - (a.z + t * ab[2]),
  );
}

describe('WO-1190 shallow slope filter', () => {
  it('splits at steep samples rather than bridging across the removed span', () => {
    const pass = new Float64Array([
      0, 0, 0, 1, 0, 0, 2, 0, 2, 3, 0, 2, 4, 0, 0, 5, 0, 0,
    ]);
    // Four derivative samples per point: x-, x+, y-, y+. The middle two
    // points have dz/dx=2 (63.4 deg); the outer pairs are horizontal.
    const neighbor = new Float64Array([
      0, 0, 0, 0, 0, 0, 0, 0,
      0, 4, 2, 2, 0, 4, 2, 2,
      0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    const pieces = splitParallelPassByMaxSlope(pass, neighbor, 1, 30);
    expect(pieces.map(piece => Array.from(piece))).toEqual([
      [0, 0, 0, 1, 0, 0],
      [4, 0, 0, 5, 0, 0],
    ]);
  });

  it('seam (Architect 11-13): grows a shallow piece into the steep span only while the steep half left material', () => {
    const pass = new Float64Array([0, 0, 0, 1, 0, 0, 2, 0, 2, 3, 0, 2, 4, 0, 0, 5, 0, 0]);
    const neighbor = new Float64Array([
      0, 0, 0, 0, 0, 0, 0, 0,
      0, 4, 2, 2, 0, 4, 2, 2,
      0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    // Rest stands only at x=2: the left piece takes it, x=3 stays out, and
    // nothing bridges to the right piece.
    const rest = (p: Float64Array, i: number) => p[3 * i] === 2;
    const pieces = splitParallelPassByMaxSlope(pass, neighbor, 1, 30, rest);
    expect(pieces.map(piece => Array.from(piece))).toEqual([
      [0, 0, 0, 1, 0, 0, 2, 0, 2],
      [4, 0, 0, 5, 0, 0],
    ]);
    // A 4 mm ball on a 45 deg CL slope touches R/sqrt(2) uphill and R(1-1/sqrt(2)) above its tip.
    const c = cutterContactPoint({ kind: 'ball', diameter: 4 }, 10, 0, 5, 1, 0);
    expect(c.x).toBeCloseTo(10 + 2 / Math.SQRT2, 9);
    expect(c.z).toBeCloseTo(5 + 2 * (1 - 1 / Math.SQRT2), 9);
  });

  it('keeps one-way climb identical with maxSlopeDeg absent or zero', async () => {
    const kernel = new BvhKernel();
    const mesh = kernel.uploadMesh(hemisphereOnSlab(8, { x: 24, y: 24, t: 4 }));
    const input: ParallelFinishInput = {
      mesh, cutter: { kind: 'ball', diameter: 4 }, stepover: 2, angleDeg: 0,
      tolerance: 0.05, xyBounds: { minX: 0, minY: 0, maxX: 24, maxY: 24 },
      heights: { clearanceZ: 20, retractZ: 17, feedZ: 15 }, zSeed: 0,
    };
    try {
      const absent = await parallelFinish(kernel, input);
      const zero = await parallelFinish(kernel, { ...input, maxSlopeDeg: 0 });
      expect(JSON.stringify(zero)).toBe(JSON.stringify(absent));
      for(let i=1;i<absent.moves.length;i++) {
        if(absent.moves[i].role==='cut') {
          expect(absent.moves[i].x,'T5: default climb runs against +Y scanline progression').toBeLessThanOrEqual(absent.moves[i-1].x+1e-9);
        }
      }
      // P4-93 TEST-WRONG: historical Parallel hashes/counts are not the
      // maxSlope contract; retain absent/zero equality and climb above.

      const filtered = await parallelFinish(kernel, { ...input, maxSlopeDeg: 30 });
      expect(filtered.moves.some(move => move.role === 'cut')).toBe(true);
      expect(filtered.moves.some(move => move.role === 'stepover')).toBe(false);
      expect(filtered.moves.filter(move => move.role === 'rapid').length).toBeGreaterThan(2);
    } finally {
      kernel.releaseMesh(mesh);
    }
  }, 120_000);
});

describe('WO-1190 composite operation', () => {
  const base = {
    partMesh: PART,
    tool: TOOL,
    resolvedHeights: HEIGHTS,
  };

  it('starts shallow geometry while steep is pending and links only after the steep snapshot',async()=>{
    const calls:Array<{family:string;input:unknown}>=[],client=recordingClient(calls);
    Object.defineProperty(client,'supportsDeferredLinking',{value:true});
    const remainingStock={bounds:{minX:-5,minY:-5,minZ:0,maxX:15,maxY:15,maxZ:4},
      nx:200,ny:200,resolutionMm:.1,topZ:new Float32Array(40_000),bottomZ:0};
    let release!:()=>void,started!:()=>void,linked=false;
    const held=new Promise<void>(resolve=>{release=resolve}),geometry=new Promise<void>(resolve=>{started=resolve});
    client.generateWaterline=async(_input,opts)=>{opts?.onDispatched?.();await held;return {...waterlineIr(),remainingStock};};
    client.generateParallelFinish=async(input,opts)=>{
      started();
      const context=opts?.linkingReady ? await opts.linkingReady : input.linking;
      expect(context?.remaining).toBe(remainingStock);linked=true;
      return parallelIr();
    };
    const running=computeSteepShallow3dMoves({...base,client,
      linking:{remaining:remainingStock,motion:{rapidRate:6000,feedRate:800,plungeRate:250,floorHopMm:.3}},
      params:{...DEFAULT_STEEP_SHALLOW3D_PARAMS,thresholdDeg:30}});
    try {
      const early=await Promise.race([geometry.then(()=>true),new Promise<boolean>(resolve=>setTimeout(()=>resolve(false),1000))]);
      expect(early,'independent geometry must start before the steep half completes').toBe(true);
      expect(linked,'stock-dependent linking must still wait').toBe(false);
    } finally {release();await running;}
    expect(linked).toBe(true);
  });

  it.each(['waterline','parallel'] as const)('drains the sibling and preserves the primary %s error',async family=>{
    const client=recordingClient([]);Object.defineProperty(client,'supportsDeferredLinking',{value:true});
    const failure=new Error('primary '+family+' failure');
    let rejectSteep!:(error:unknown)=>void,shallowStarted!:()=>void,cleaned=false;
    const started=new Promise<void>(resolve=>{shallowStarted=resolve;});
    client.generateWaterline=async(_input,opts)=>{
      opts?.onDispatched?.();
      try {await new Promise<void>((_resolve,reject)=>{
        rejectSteep=reject;
        opts?.signal?.addEventListener('abort',()=>{const e=new Error('sibling aborted');e.name='AbortError';reject(e);},{once:true});
      });return waterlineIr();} finally {if(family==='parallel')cleaned=true;}
    };
    client.generateParallelFinish=async(_input,opts)=>{
      shallowStarted();
      if(family==='parallel')throw failure;
      try {await opts?.linkingReady;return parallelIr();} finally {cleaned=true;}
    };
    const result=computeSteepShallow3dMoves({...base,client,params:{...DEFAULT_STEEP_SHALLOW3D_PARAMS,thresholdDeg:30}});
    const rejected=expect(result).rejects.toBe(failure);
    await started;if(family==='waterline')rejectSteep(failure);
    await rejected;expect(cleaned).toBe(true);
  });

  it.each(['waterline','parallel','both'] as const)('preserves accepted empty %s halves with deferred geometry',async empty=>{
    const client=recordingClient([]);Object.defineProperty(client,'supportsDeferredLinking',{value:true});
    client.generateWaterline=async(_input,opts)=>{
      opts?.onDispatched?.();
      if(empty!=='parallel')throw new Error('waterline_3d produced no toolpath moves. empty steep');
      return waterlineIr();
    };
    client.generateParallelFinish=async(_input,opts)=>{
      if(empty!=='waterline')throw new Error('parallel_3d produced no toolpath moves. empty shallow');
      await opts?.linkingReady;return parallelIr();
    };
    const result=computeSteepShallow3dMoves({...base,client,params:{...DEFAULT_STEEP_SHALLOW3D_PARAMS,thresholdDeg:30}});
    if(empty==='both')await expect(result).rejects.toThrow('both finish regions were empty');
    else expect((await result).moves.filter(m=>m.role==='cut')).toHaveLength(2);
  });

  it('aggregates overlapping progress monotonically and completes after composition',async()=>{
    const client=recordingClient([]);Object.defineProperty(client,'supportsDeferredLinking',{value:true});
    const progress:number[]=[];
    client.generateWaterline=async(_input,opts)=>{
      opts?.onDispatched?.();opts?.onProgress?.(0);opts?.onProgress?.(.5);
      await new Promise<void>(resolve=>setImmediate(resolve));opts?.onProgress?.(1);return waterlineIr();
    };
    client.generateParallelFinish=async(_input,opts)=>{
      opts?.onProgress?.(0);opts?.onProgress?.(.5);opts?.onProgress?.(.9);
      await opts?.linkingReady;opts?.onProgress?.(1);return parallelIr();
    };
    await computeSteepShallow3dMoves({...base,client,onProgress:f=>progress.push(f),params:{...DEFAULT_STEEP_SHALLOW3D_PARAMS,thresholdDeg:30}});
    expect(progress.at(-1)).toBe(1);expect(progress.slice(0,-1).every(f=>f<1)).toBe(true);
    expect(progress).toEqual([...progress].sort((a,b)=>a-b));
  });

  it('carries the worker stock snapshot into shallow without a second steep replay', async()=>{
    const calls: Array<{family:string;input:unknown}>=[];
    const client=recordingClient(calls);
    const remainingStock={bounds:{minX:-5,minY:-5,minZ:0,maxX:15,maxY:15,maxZ:4},
      nx:200,ny:200,resolutionMm:0.1,topZ:new Float32Array(40_000),bottomZ:0};
    const generate=client.generateWaterline.bind(client);
    client.generateWaterline=async (input,opts)=>({...await generate(input,opts),remainingStock});
    const joined = await computeSteepShallow3dMoves({...base,client,
      linking:{remaining:remainingStock,motion:{rapidRate:6000,feedRate:800,plungeRate:250,floorHopMm:0.3}},
      params:{...DEFAULT_STEEP_SHALLOW3D_PARAMS,thresholdDeg:30}});
    expect((calls[0].input as WaterlineClientInput).captureLinkStock).toBe(true);
    expect((calls[1].input as ParallelFinishClientInput).linking?.remaining).toBe(remainingStock);
    const endSteep=joined.moves.findIndex(m=>m.role==='cut'&&m.x===0&&m.y===2);
    const startShallow=joined.moves.findIndex(m=>m.role==='cut'&&m.x===1);
    expect(Math.max(...joined.moves.slice(endSteep+1,startShallow).map(m=>m.z))).toBeLessThanOrEqual(0.3);
    expect(joined.moves[startShallow-1]).toMatchObject({x:0,y:0,z:0});
  });

  it('keeps the last steep cut when no final lift was emitted',async()=>{
    const calls:Array<{family:string;input:unknown}>=[];
    const client=recordingClient(calls);
    const remainingStock={bounds:{minX:-5,minY:-5,minZ:0,maxX:15,maxY:15,maxZ:4},
      nx:200,ny:200,resolutionMm:0.1,topZ:new Float32Array(40_000),bottomZ:0};
    client.generateWaterline=async()=>{
      const ir=waterlineIr();
      return {...ir,moves:ir.moves.slice(0,-1).map(m=>({...m,z:10})),remainingStock};
    };
    const result=await computeSteepShallow3dMoves({...base,client,
      linking:{remaining:remainingStock,motion:{rapidRate:6000,feedRate:800,plungeRate:250,floorHopMm:0.3}},
      params:{...DEFAULT_STEEP_SHALLOW3D_PARAMS,thresholdDeg:30}});
    expect(result.moves.filter(m=>m.role==='cut')).toHaveLength(4);
    expect(result.moves.some(m=>m.role==='cut'&&m.x===0&&m.y===2&&m.z===10)).toBe(true);
  });

  it('runs constant-Z steep paths first, raster shallow paths second, and overlaps the threshold', async () => {
    const calls: Array<{ family: string; input: unknown }> = [];
    const result = await computeSteepShallow3dMoves({
      ...base,
      params: { ...DEFAULT_STEEP_SHALLOW3D_PARAMS, thresholdDeg: 30 },
      client: recordingClient(calls),
    });
    expect(calls.map(call => call.family)).toEqual(['waterline', 'parallel']);
    const steepInput = calls[0].input as WaterlineClientInput;
    const shallowInput = calls[1].input as ParallelFinishClientInput;
    expect(steepInput.minSlopeDeg).toBe(30 - STEEP_SHALLOW_OVERLAP_DEG / 2);
    expect(shallowInput.maxSlopeDeg).toBe(30 + STEEP_SHALLOW_OVERLAP_DEG / 2);

    const cutRuns: ToolpathMove[][] = [];
    for (const move of result.moves) {
      if (move.role === 'cut') {
        if (cutRuns.length === 0 || result.moves[result.moves.indexOf(move) - 1]?.role !== 'cut') cutRuns.push([]);
        cutRuns[cutRuns.length - 1].push(move);
      }
    }
    expect(new Set(cutRuns[0].map(move => move.z)).size).toBe(1);
    expect(new Set(cutRuns[1].map(move => move.z)).size).toBeGreaterThan(1);

    const samples: Array<[number, number, number]> = [
      [0, 1, 0], [0, 1.5, 0], [0, 2, 0],
      [1, 0, 0.2], [1.5, 0, 0.3], [2, 0, 0.4],
    ];
    const cutSegments: Array<[ToolpathMove, ToolpathMove]> = [];
    for (let i = 1; i < result.moves.length; i++) {
      if (result.moves[i - 1].role === 'cut' && result.moves[i].role === 'cut') {
        cutSegments.push([result.moves[i - 1], result.moves[i]]);
      }
    }
    const distances = samples.map(point => Math.min(...cutSegments.map(([a, b]) => distanceToSegment(point, a, b))));
    const covered = distances.filter(distance => distance <= DEFAULT_STEEP_SHALLOW3D_PARAMS.tolerance).length;
    expect(covered / samples.length).toBe(1);
    expect(Math.max(...distances)).toBeLessThanOrEqual(DEFAULT_STEEP_SHALLOW3D_PARAMS.tolerance);
    console.log(`WO-1190 coverage: ${covered}/${samples.length} = 100%; max gap ${Math.max(...distances).toFixed(6)} mm`);
  });

  it('under Scallop runs the rings first and hands Waterline their stock, with no flat-face levels (F1c, board #25)', async () => {
    const run = async (shallowStrategy: 'parallel' | 'scallop', stockBoundary = false) => {
      const calls: Array<{ family: string; input: unknown }> = [];
      const client = {
        ...recordingClient(calls),
        async generateScallopFinish(input: unknown): Promise<ToolpathIR> {
          calls.push({ family: 'scallop', input });
          return { ...parallelIr(), meta: { strategyId: 'scallop_finish', cutterId: 'ball-d4',
            ...((input as { wallRestTransition?: boolean }).wallRestTransition ? { params: { transitionSeedZ: [8] } } : {}) } };
        },
      } as unknown as Cam3dClient;
      await computeSteepShallow3dMoves({
        ...base,
        pathStageSlot: 'op-1',
        ...(stockBoundary
          ? { boundary: [new Float64Array([-50, -50, 50, -50, 50, 50, -50, 50])], boundaryKind: 'stock' as const }
          : {}),
        params: { ...DEFAULT_STEEP_SHALLOW3D_PARAMS, thresholdDeg: 30, shallowStrategy, useStockBoundary: stockBoundary },
        client,
      });
      return calls;
    };
    const raster = await run('parallel');
    expect(raster.map(call => call.family)).toEqual(['waterline', 'parallel']);
    expect((raster[0].input as WaterlineClientInput).flatAreaDetection).toBe(true);
    // Board #25: the rings go first with no slope limit (main's Scallop); the Waterline half is
    // handed the stock they leave and cuts only the passes that meet it.
    const scallop = await run('scallop');
    expect(scallop.map(call => call.family)).toEqual(['scallop', 'waterline']);
    expect((scallop[0].input as { maxSlopeDeg?: number }).maxSlopeDeg).toBeUndefined();
    // BETA-PLAN S8a: the operation's slot reaches the rings, so a feeds-only Generate reuses them.
    expect((scallop[0].input as { pathStageSlot?: string }).pathStageSlot).toBe('op-1');
    const steep = scallop[1].input as WaterlineClientInput;
    expect(steep.flatAreaDetection).toBe(false);
    expect(steep.cutsRestOnly).toBe(true);
    expect((scallop[0].input as { wallRestTransition?: boolean }).wallRestTransition).toBeUndefined();
    expect(steep.restDepthMm).toBeCloseTo(0.01 + DEFAULT_STEEP_SHALLOW3D_PARAMS.tolerance, 9);
    // The owner's Scallop card (11-20): with the part-shaped boundary the outside wall is Contour's;
    // a stock boundary reaches past the part and takes it in.
    expect(steep.overPartOnly).toBe(true);
    const stock = await run('scallop', true);
    expect((stock[1].input as WaterlineClientInput).overPartOnly).toBeUndefined();
    // Owner 2026-11-20 / P1-F2: only a wall-owning composer may reseed.
    // Its revised join must not excuse a ridge by adding machining tolerance.
    expect((stock[0].input as { wallRestTransition?: boolean }).wallRestTransition).toBe(true);
    expect((stock[1].input as WaterlineClientInput).restDepthMm).toBeCloseTo(0.01, 9);
  });

  it('degrades at 0 deg and 90 deg to standalone waterline and parallel output', async () => {
    const zeroCalls: Array<{ family: string; input: unknown }> = [];
    const zero = await computeSteepShallow3dMoves({
      ...base,
      params: { ...DEFAULT_STEEP_SHALLOW3D_PARAMS, thresholdDeg: 0 },
      client: recordingClient(zeroCalls),
    });
    expect(zeroCalls.map(call => call.family)).toEqual(['waterline']);
    expect(zero.moves).toEqual(waterlineIr().moves.map(move => ({
      type: move.t, x: move.x, y: move.y, z: move.z, role: move.role,
    })));

    const ninetyCalls: Array<{ family: string; input: unknown }> = [];
    const ninety = await computeSteepShallow3dMoves({
      ...base,
      params: { ...DEFAULT_STEEP_SHALLOW3D_PARAMS, thresholdDeg: 90 },
      client: recordingClient(ninetyCalls),
    });
    expect(ninetyCalls.map(call => call.family)).toEqual(['parallel']);
    expect(ninety.moves).toEqual(parallelIr().moves.map(move => ({
      type: move.t, x: move.x, y: move.y, z: move.z, role: move.role,
    })));
  });

  it('reads exactly the authored operation fields and repairs invalid values', () => {
    expect(readSteepShallow3dParams({})).toEqual(DEFAULT_STEEP_SHALLOW3D_PARAMS);
    expect(readSteepShallow3dParams({
      thresholdDeg: 42, stepdown: 0.6, stepover: 0.4, angleDeg: 45,
      tolerance: 0.02, stockToLeave: 0.1, useStockBoundary: true, finishDepth: 3,
    })).toEqual({
      direction: 'zigzag', // Owner 2026-11-12, spec T5.
      thresholdDeg: 42, stepdown: 0.6, stepover: 0.4, angleDeg: 45,
      tolerance: 0.02, stockToLeave: 0.1, useStockBoundary: true, finishDepth: 3,
    });
  });

  it('persists and resolves its own Smart Height target-field authority', () => {
    const intent = buildSteepShallow3dSmartIntent({
      setupId: 'setup-1',
      geometryIds: ['part-1'],
      safetyIntent: defaultHeightIntent(),
      finishDepthMm: 2,
    });
    expect(intent.policy).toEqual({
      operationType: 'steep_shallow_3d',
      variant: 'bounded_surface',
    });
    expect(steepShallow3dHeightDraftFromIntent(intent)).toEqual({
      mode: 'bounded_surface',
      finishDepthMm: 2,
    });
    const evidence = buildSteepShallow3dEvidenceContext({
      revision: { projectRevision: 'p1', setupRevision: 's1', operationRevision: 'o1' },
      wcsOriginMachineMm: 0,
      operationId: 'op-1',
      geometryIds: ['part-1'],
      target: {
        geometryId: 'part-1',
        artifactId: 'mesh:part-1',
        boundsMachineMm: { minX: 0, minY: 0, minZ: 0, maxX: 10, maxY: 10, maxZ: 4 },
        fingerprint: 'part-fp',
        representation: 'steep-shallow-target-surface-field',
      },
    });
    const resolved = resolveSteepShallow3dSmartHeights({
      intent,
      evidence,
      geometryIds: ['part-1'],
      geometryPositionZ: 0,
    });
    expect(resolved.plan.policy.operationType).toBe('steep_shallow_3d');
    expect(resolved.localHeights).toMatchObject({ topZ: 4, bottomZ: 2 });
    expect(resolved.finishDepthMm).toBe(2);
  });
});
