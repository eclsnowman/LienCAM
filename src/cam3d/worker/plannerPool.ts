// cam3d worker: the bounded geometry worker pool (WO-2096). Adaptive's 2D
// plans and Waterline's independent slices share these same slots. Each worker
// runs one request at a time; requests queue in order. Waterline classification
// and linking still consume slice results in their original level order.
//
// A cancelled request leaves the queue, or -- if a worker is already planning
// it -- that worker is terminated and a fresh one is spawned on demand: the
// synchronous planner cannot be interrupted any other way. A failed worker is
// retired the same way and its request rejects, so the caller plans it itself.

import type { AdaptiveLevelPlanRequest, AdaptivePlannerPool } from '../rough/adaptivePlanCache';
import type { FeatureResult } from '../rough/engineEntry';
import type { LinkProofJob, LinkProofResult } from '../rough/levelLinkProof';
import type { FeedScaleJob } from './loadFeed3d';
import type { IrMove } from '../ir/types';
import type { Ring } from '../geom2d';
import type { WaterlineSliceJob, WaterlineSlicePool } from '../kernel/pooledWaterline';

export type PlannerWorkerRequest =
  | { kind?: 'adaptive'; request: AdaptiveLevelPlanRequest }
  | { kind: 'waterline'; job: WaterlineSliceJob; request?: never }
  | { kind: 'link-proof'; job: LinkProofJob; request?: never }
  | { kind: 'feed-scale'; job: FeedScaleJob; request?: never };

export type PlannerWorkerResponse =
  | { ok: true; kind?: 'adaptive'; result: FeatureResult }
  | { ok: true; kind: 'waterline'; loops: Ring[] }
  | { ok: true; kind: 'link-proof'; proof: LinkProofResult }
  | { ok: true; kind: 'feed-scale'; moves: IrMove[] }
  | { ok: false; error: string; name?: string };

/** The slice of a Worker the pool uses (fakes in tests). */
export interface PlannerWorkerLike {
  onmessage: ((event: MessageEvent<PlannerWorkerResponse>) => void) | null;
  onerror: ((event: Event) => void) | null;
  postMessage(message: PlannerWorkerRequest): void;
  terminate(): void;
}

interface Task {
  readonly message: PlannerWorkerRequest;
  readonly signal: AbortSignal | undefined;
  readonly resolve: (response: Extract<PlannerWorkerResponse, { ok: true }>) => void;
  readonly reject: (error: Error) => void;
  worker?: PlannerWorkerLike;
  /** Evidence (pack v4 step A): when the task was queued, started, and whether it started on a fresh worker. */
  readonly queuedAt: number;
  startedAt?: number;
  fresh?: boolean;
}

function abortError(): Error {
  const error = new Error('planner pool: request cancelled');
  error.name = 'AbortError';
  return error;
}

export class WorkerPlannerPool implements AdaptivePlannerPool, WaterlineSlicePool {
  private readonly spawn: () => PlannerWorkerLike;
  private readonly size: number;
  private readonly idle: PlannerWorkerLike[] = [];
  private readonly queue: Task[] = [];
  private readonly running = new Set<Task>();
  private live = 0;
  private readonly bornAt = performance.now();
  private planSeq = 0;
  private readonly workerIds = new WeakMap<PlannerWorkerLike, number>();
  private spawned = 0;

  constructor(spawn: () => PlannerWorkerLike, size: number) {
    if (!Number.isInteger(size) || size < 1) {
      throw new Error(`WorkerPlannerPool: size must be a positive integer, got ${size}`);
    }
    this.spawn = spawn;
    this.size = size;
  }

  /** Workers currently alive (idle or planning). */
  get liveWorkers(): number {
    return this.live;
  }

  async plan(request: AdaptiveLevelPlanRequest, signal?: AbortSignal): Promise<FeatureResult> {
    const response = await this.enqueue({ request }, signal);
    if (response.kind === 'waterline' || response.kind === 'link-proof' || response.kind === 'feed-scale') throw new Error('planner pool: unexpected response');
    return response.result;
  }

  async scaleFeeds(job: FeedScaleJob, signal?: AbortSignal): Promise<IrMove[]> {
    const response = await this.enqueue({ kind: 'feed-scale', job }, signal);
    if (response.kind !== 'feed-scale') throw new Error('planner pool: unexpected response');
    return response.moves;
  }

  async proveLinks(job: LinkProofJob, signal?: AbortSignal): Promise<LinkProofResult> {
    const response = await this.enqueue({ kind: 'link-proof', job }, signal);
    if (response.kind !== 'link-proof') throw new Error('planner pool: unexpected response');
    return response.proof;
  }

  async slice(job: WaterlineSliceJob, signal?: AbortSignal): Promise<Ring[]> {
    const response = await this.enqueue({ kind: 'waterline', job }, signal);
    if (response.kind !== 'waterline') throw new Error('planner pool: unexpected adaptive response');
    return response.loops;
  }

  private enqueue(message: PlannerWorkerRequest, signal?: AbortSignal): Promise<Extract<PlannerWorkerResponse, { ok: true }>> {
    if (signal?.aborted) return Promise.reject(abortError());
    return new Promise((resolve, reject) => {
      const task: Task = { message, signal, resolve, reject, queuedAt: performance.now() };
      signal?.addEventListener('abort', () => this.cancel(task), { once: true });
      this.queue.push(task);
      this.pump();
    });
  }

  /** Terminate every worker and reject everything still queued or running. */
  dispose(): void {
    for (const task of this.queue.splice(0)) task.reject(abortError());
    for (const task of [...this.running]) this.cancel(task);
    for (const worker of this.idle.splice(0)) this.retire(worker);
  }

  private pump(): void {
    while (this.queue.length > 0) {
      // One signal can cancel a whole batch. An earlier task's abort handler
      // can pump before the later handlers run; never launch those cancelled
      // queued jobs just to terminate them again.
      if (this.queue[0].signal?.aborted) {
        this.queue.shift()!.reject(abortError());
        continue;
      }
      let worker = this.idle.pop();
      if (worker === undefined) {
        if (this.live >= this.size) return;
        try { worker = this.spawn(); this.workerIds.set(worker, this.spawned++); }
        catch (error) {
          this.queue.shift()!.reject(Object.assign(new Error(`planner worker unavailable: ${String(error)}`), { name: 'PlannerWorkerUnavailable' }));
          continue;
        }
        this.live++;
        this.queue[0].fresh = true;
      }
      this.run(worker, this.queue.shift()!);
    }
  }

  private run(worker: PlannerWorkerLike, task: Task): void {
    task.worker = worker;
    task.startedAt = performance.now();
    this.running.add(task);
    worker.onmessage = (event) => {
      task.worker = undefined;
      this.running.delete(task);
      worker.onmessage = null;
      worker.onerror = null;
      const response = event.data;
      // Per-level proofs/feed replays can leave >1 GB of heap and backing storage
      // in one worker. Release it before the next level instead of retaining all
      // completed replay heaps through Generate (P4-4, 8 GB host budget).
      // A native abort also poisons its module; later jobs need a fresh worker.
      if (task.message.kind === 'link-proof' || task.message.kind === 'feed-scale'
        || (!response.ok && response.name === 'OclModulePoisoned')) this.retire(worker);
      else this.idle.push(worker);
      if (task.message.kind === undefined || task.message.kind === 'adaptive') this.markPlan(task, worker, response.ok);
      if (response.ok) task.resolve(response);
      else task.reject(Object.assign(new Error(`planner worker: ${response.error}`), { name: response.name ?? 'Error' }));
      this.pump();
    };
    worker.onerror = () => {
      task.worker = undefined;
      this.running.delete(task);
      this.retire(worker);
      task.reject(Object.assign(new Error('planner worker failed'), { name: 'PlannerWorkerUnavailable' }));
      this.pump();
    };
    try { worker.postMessage(task.message); }
    catch (error) {
      task.worker = undefined;
      this.running.delete(task);
      this.retire(worker);
      task.reject(Object.assign(new Error(`planner worker unavailable: ${String(error)}`), { name: 'PlannerWorkerUnavailable' }));
      this.pump();
    }
  }

  /** Evidence line per pooled 2D plan: size, queue wait, run time on the worker (includes message transfer). */
  private markPlan(task: Task, worker: PlannerWorkerLike, ok: boolean): void {
    const request = task.message.request;
    if (request === undefined) return;
    const now = performance.now(), started = task.startedAt ?? now;
    const points = request.feature.boundary.length + (request.feature.holes ?? []).reduce((sum, hole) => sum + hole.length, 0);
    console.log('ADAPTIVE_STAGE ' + JSON.stringify({ event: 'pool-plan', seq: this.planSeq++, ok, points,
      worker: this.workerIds.get(worker) ?? -1, fresh: task.fresh === true,
      queuedAt: Math.round(task.queuedAt - this.bornAt), startAt: Math.round(started - this.bornAt), endAt: Math.round(now - this.bornAt),
      waitMs: Math.round(started - task.queuedAt), runMs: Math.round(now - started) }));
  }

  private cancel(task: Task): void {
    const queued = this.queue.indexOf(task);
    if (queued >= 0) {
      this.queue.splice(queued, 1);
      task.reject(abortError());
      return;
    }
    const worker = task.worker;
    if (worker === undefined) return; // already settled
    task.worker = undefined;
    this.running.delete(task);
    this.retire(worker);
    task.reject(abortError());
    this.pump();
  }

  private retire(worker: PlannerWorkerLike): void {
    worker.onmessage = null;
    worker.onerror = null;
    worker.terminate();
    this.live--;
  }
}
