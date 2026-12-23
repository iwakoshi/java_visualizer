import { activeProcessorCount } from '../flags/rules';
import type { Params } from './types';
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
  const onCpu = Math.min(Math.max(1, Math.ceil((served * x.cpuUs) / 1e6)), activeProcessorCount(p), maxThreads);
  const total = Math.min(maxThreads, Math.max(onCpu, Math.round((served * (p.ioMs + x.cpuUs / 1000)) / 1000)));
  return { total, onCpu, waiting: total - onCpu, excessRps, limit };
}
