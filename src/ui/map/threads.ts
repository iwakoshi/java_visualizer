import { APP_POOL_THREADS } from '../../engine/constants';
import type { LaneTimeline, Phase, SimState } from '../../engine/types';

export type ThreadKind = SimState['lanes'][keyof SimState['lanes']]['threads'][number]['kind'];

/** Color per thread kind: app threads blue (mockup), compiler threads in their JIT tier color, GC orange. */
export const THREAD_COLORS: Record<ThreadKind, string> = {
  app: '#60a5fa', 'jit-c1': '#22d3ee', 'jit-c2': '#a78bfa', gc: '#f97316',
};

/** "worker-1" → "w-1", "ForkJoinPool-1-worker-3" → "c-3" (carrier), "C2 CompilerThread0" → "C2#0", "GC Thread#3" → "GC#3", "G1 Conc#0" → "Conc#0", "ZWorker#1" → "ZW#1", "VM Thread" → "VM": fits a miniature core square. */
export function shortThread(name: string): string {
  const worker = /^worker-(\d+)$/.exec(name);
  if (worker) return `w-${worker[1]}`;
  const carrier = /^ForkJoinPool-1-worker-(\d+)$/.exec(name);
  if (carrier) return `c-${carrier[1]}`;
  const jit = /^(C[12]) CompilerThread(\d+)$/.exec(name);
  if (jit) return `${jit[1]}#${jit[2]}`;
  const gc = /^(GC Thread|G1 Conc|ZWorker)#(\d+)$/.exec(name);
  if (gc) return `${{ 'GC Thread': 'GC', 'G1 Conc': 'Conc', ZWorker: 'ZW' }[gc[1]]}#${gc[2]}`;
  if (name === 'VM Thread') return 'VM';
  return name;
}

/**
 * Pool threads ready to run but off the CPU, a display figure: when the CPU is the limit, the load it cannot serve
 * takes every free pool thread. 0 with another limit, and with virtual threads, which have no such total.
 */
export function readyPoolThreads(flight: SimState['lanes'][keyof SimState['lanes']]['flight']): number {
  if (flight?.threads !== 'platform' || flight.limit !== 'cpu') return 0;
  return APP_POOL_THREADS - flight.onCpu - flight.waiting;
}

type Thread = SimState['lanes'][keyof SimState['lanes']]['threads'][number];

/** Compiler threads with work at run ms `simMs`: the lane sample's busy count (0 outside the run). */
export function busyCompilerThreads(lane: LaneTimeline | undefined, phase: Phase, simMs: number): number {
  if (!lane || phase !== 'run') return 0;
  let lo = 0;
  let hi = lane.samples.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (lane.samples[mid].t <= simMs) lo = mid + 1; else hi = mid;
  }
  return lane.samples[Math.max(0, lo - 1)]?.compilingThreads ?? 0;
}

/**
 * Threads that want a CPU but have none, and compiler threads idle on an empty queue (not runnable, so not
 * waiting for a core). Busy compiler threads are the first `busy` of the C1…C2 list, as the engine assigns them.
 * Workers stopped by a GC pause and idle carriers are not runnable either; GC threads beyond the cores are.
 */
export function splitWaiting(threads: Thread[], busy: number): { waiting: Thread[]; idleJit: Thread[] } {
  const jit = threads.filter((th) => th.kind === 'jit-c1' || th.kind === 'jit-c2');
  const working = new Set(jit.slice(0, busy));
  return {
    waiting: threads.filter((th) => th.core === null && !th.paused && !th.idle && (th.kind === 'app' || th.kind === 'gc' || working.has(th))),
    idleJit: jit.filter((th) => !working.has(th)),
  };
}
