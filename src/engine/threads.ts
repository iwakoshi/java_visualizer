import { activeProcessorCount } from '../flags/rules';
import type { AppThreads, Params, SampledThread } from './types';
import { APP_POOL_THREADS } from './constants';

/** Requests/s the platform thread pool can hold: each request keeps a thread for its wait plus its CPU time. Infinity when virtual or ioMs = 0. */
export function poolCapacityRps(p: Params, cpuUs: number): number {
  if (p.threads === 'virtual' || p.ioMs === 0) return Infinity;
  return (APP_POOL_THREADS * 1000) / (p.ioMs + cpuUs / 1000);
}

/** The pool limit counting the wait only (the round number shown to the reader); null without a wait. */
export function poolCeilingRps(ioMs: number): number | null {
  return ioMs > 0 ? (APP_POOL_THREADS * 1000) / ioMs : null;
}

/**
 * Requests in flight at one sample. The inputs (liveRps, cpuUs) must come from the same sample, never interpolated;
 * `limit` means nothing before the lane is ready.
 */
export interface InFlight {
  total: number; onCpu: number; waiting: number;
  excessRps: number;                      // offered load above liveRps
  limit: 'load' | 'pool' | 'cpu';         // what bounds the served rate
}

/** Requests in flight by Little's law: served/s × (wait + CPU per request). Uses liveRps, so a GC pause does not empty the counts. */
export function inFlight(p: Params, x: { liveRps: number; cpuUs: number }): InFlight {
  const excessRps = Math.max(0, p.load - x.liveRps);
  // the loop takes min(cpu, pool), so a pool-bound liveRps equals the pool limit
  const limit = excessRps === 0 ? 'load' : x.liveRps >= poolCapacityRps(p, x.cpuUs) ? 'pool' : 'cpu';
  const served = Math.min(p.load, x.liveRps);
  if (served <= 0) return { total: 0, onCpu: 0, waiting: 0, excessRps, limit };
  const maxThreads = p.threads === 'platform' ? APP_POOL_THREADS : Infinity;
  // 1e-9: float noise on a whole number of CPUs must not add one
  const onCpu = Math.min(Math.max(1, Math.ceil((served * x.cpuUs) / 1e6 - 1e-9)), activeProcessorCount(p), maxThreads);
  const total = Math.min(maxThreads, Math.max(onCpu, Math.round((served * (p.ioMs + x.cpuUs / 1000)) / 1000)));
  return { total, onCpu, waiting: total - onCpu, excessRps, limit };
}

/**
 * App threads with something to run. When the CPU is the limit there is work for every active CPU: `onCpu` counts only
 * the CPUs that compiler and concurrent GC threads leave over, and the threads without a core wait for one.
 */
export function runnableThreads(p: Params, f: InFlight): number {
  if (f.limit !== 'cpu') return f.onCpu;
  const apc = activeProcessorCount(p);
  return p.threads === 'platform' ? Math.min(APP_POOL_THREADS, apc) : apc;
}

/** Threads in the illustrative sample, at most. */
export const SAMPLE_MAX = 12;
/** Story ms between moves of the sample. */
export const SAMPLE_TICK_MS = 400;
/** Sampled threads shown on a core (when the sample leaves requests out) and ready to run, at most. */
const SAMPLE_CPU_MAX = 4;
const SAMPLE_READY_MAX = 3;

const threadName = (kind: AppThreads, i: number) => `${kind === 'virtual' ? 'vt' : 'worker'}-${i}`;

/** The `n` thread names of a kind, starting one further along the ring at every tick. */
function ringNames(kind: AppThreads, n: number, storyMs: number): string[] {
  const tick = Math.floor(storyMs / SAMPLE_TICK_MS);
  return Array.from({ length: n }, (_, i) => threadName(kind, ((tick + i) % n) + 1));
}

/**
 * Up to SAMPLE_MAX threads circulating between the places a request goes through; illustrative, the totals are in `f`.
 * `ready` is used only when the CPU is the limit. `onCpu` names the `busy` threads with something to run (see
 * runnableThreads), in core order: the sampled ones first, then the names after the sample.
 */
export function sampleThreads(f: InFlight, kind: AppThreads, storyMs: number, busy = f.onCpu): { sample: SampledThread[]; onCpu: string[] } {
  const n = Math.min(SAMPLE_MAX, f.total);
  const names = ringNames(kind, n, storyMs);
  const cpu = f.total > SAMPLE_MAX ? Math.min(f.onCpu, SAMPLE_CPU_MAX) : f.onCpu;
  const ready = f.limit === 'cpu' ? SAMPLE_READY_MAX : 0;
  const sample = names.map((name, i): SampledThread => ({ name, place: i < cpu ? 'cpu' : i < cpu + ready ? 'ready' : 'waiting' }));
  const extra = Array.from({ length: busy - cpu }, (_, i) => threadName(kind, n + i + 1));
  return { sample, onCpu: [...names.slice(0, cpu), ...extra] };
}

/** Virtual threads mounted on `cpus` busy carriers when requests never wait: a ring over twice as many names. */
export function mountedWithoutWait(cpus: number, storyMs: number): string[] {
  return ringNames('virtual', 2 * cpus, storyMs).slice(0, cpus);
}
