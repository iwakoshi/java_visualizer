// Input → sizing result. Pure: nothing from the simulation enters these numbers. Memory in MiB.
import type { Collector } from '../engine/types';
import { activeProcessorCount } from '../flags/rules';

export type AppKind = 'jvm' | 'native';
export type Priority = 'balanced' | 'throughput' | 'latency' | 'footprint';
export interface ConfigInput {
  app: AppKind; cpu: number; limitCpu: boolean; memMb: number; priority: Priority; waits: boolean;
  /** Measured by the reader: live heap after a full GC, and peak memory outside the heap. */
  liveMb: number | null; offHeapMb: number | null;
}
export const DEFAULT_INPUT: ConfigInput = {
  app: 'jvm', cpu: 2, limitCpu: true, memMb: 2048, priority: 'balanced', waits: false, liveMb: null, offHeapMb: null,
};

export type Origin = 'jvm' | 'measured' | 'guide' | 'ours';
export type WarningId = 'collector-set' | 'memory-short' | 'live-tight' | 'one-cpu' | 'one-cpu-latency'
  | 'cpu-throttled' | 'serial-big-heap' | 'zgc-memory' | 'no-measurements' | 'waits' | 'reserve-floor';
export interface Warning { id: WarningId; mb?: number }            // mb: memory needed (memory-short) or the floor (reserve-floor)
export type CollectorWhy = 'native' | 'one-cpu' | 'footprint' | 'throughput' | 'latency-zgc' | 'latency-g1' | 'latency-one-cpu'
  | 'balanced';
export interface ConfigPlan {
  ok: true; heapMb: number; reserveMb: number; limitMb: number; cpus: number;
  collector: Collector; collectorWhy: CollectorWhy; options: string[]; warnings: Warning[];
  origins: { heap: Origin; reserve: Origin; limit: Origin; collector: Origin };
}
export interface ConfigRefusal { ok: false; reason: 'no-heap' | 'live-too-big'; minMemMb: number }

const up = (x: number, n: number): number => Math.ceil(x / n) * n;
const down = (x: number, n: number): number => Math.floor(x / n) * n;

/** Our recommendation: how many times the live heap the max heap should be. */
export const LIVE_FACTOR: Record<Priority, number> = { throughput: 4, latency: 4, balanced: 3, footprint: 2 };

const GC_FLAG: Record<Collector, string> = { serial: 'Serial', parallel: 'Parallel', g1: 'G1', zgc: 'Z' };

/** Below this a measured reserve is not believable: the process would not live in it. */
const RESERVE_FLOOR: Record<AppKind, number> = { jvm: 128, native: 64 };

/** 20% over the measured peak, in integers so that no float error rounds it up. */
const withMargin = (offHeapMb: number): number => Math.ceil((offHeapMb * 6) / 5);
const measuredReserve = (i: ConfigInput, offHeapMb: number): number =>
  Math.max(RESERVE_FLOOR[i.app], withMargin(offHeapMb));

/** Memory kept outside a heap of this size. */
function reserve(i: ConfigInput, heapMb: number): number {
  if (i.offHeapMb !== null) return measuredReserve(i, i.offHeapMb);
  return i.app === 'jvm' ? Math.max(256, Math.ceil(heapMb / 3)) : Math.max(64, Math.ceil(heapMb / 4));
}

/** Largest heap that leaves room for the reserve. */
function largestHeap(i: ConfigInput): number {
  if (i.offHeapMb !== null) return down(i.memMb - measuredReserve(i, i.offHeapMb), 16);
  return down(i.app === 'jvm'
    ? Math.min(i.memMb - 256, (i.memMb * 3) / 4)
    : Math.min(i.memMb - 64, (i.memMb * 4) / 5), 16);
}

function collectorFor(i: ConfigInput, cpus: number, heapMb: number): { collector: Collector; why: CollectorWhy } {
  if (i.app === 'native') return { collector: 'serial', why: 'native' };
  // The guide points to Serial on one processor only when there are no pause goals.
  if (cpus === 1) return { collector: 'serial', why: i.priority === 'latency' ? 'latency-one-cpu' : 'one-cpu' };
  if (i.priority === 'footprint') return { collector: 'serial', why: 'footprint' };
  if (i.priority === 'throughput') return { collector: 'parallel', why: 'throughput' };
  if (i.priority === 'latency') {
    return heapMb >= 2048 ? { collector: 'zgc', why: 'latency-zgc' } : { collector: 'g1', why: 'latency-g1' };
  }
  return { collector: 'g1', why: 'balanced' };
}

export function planConfig(i: ConfigInput): ConfigPlan | ConfigRefusal {
  const fit = largestHeap(i);
  const live = i.liveMb;
  if ((live !== null && fit <= live) || fit < 64) {
    const heap = Math.max(64, up((live ?? 0) * 1.5, 16));
    const reason = live !== null && fit <= live ? 'live-too-big' : 'no-heap';
    return { ok: false, reason, minMemMb: up(heap + reserve(i, heap), 64) };
  }

  const wanted = live === null ? null : Math.max(64, up(live * LIVE_FACTOR[i.priority], 16));
  const heapMb = wanted === null ? fit : Math.min(fit, wanted);
  const reserveMb = reserve(i, heapMb);
  const short = wanted !== null && fit < wanted;
  const limitMb = wanted === null || short ? i.memMb : Math.min(i.memMb, up(heapMb + reserveMb, 64));
  const cpus = activeProcessorCount({ cores: Infinity, containerCpuLimit: i.cpu });
  const { collector, why } = collectorFor(i, cpus, heapMb);

  const options = [`-Xmx${heapMb}m`];
  if (i.app === 'jvm') options.push(`-XX:+Use${GC_FLAG[collector]}GC`);
  options.push('-XX:+ExitOnOutOfMemoryError');
  // Without a quota the JVM would see every core of the machine.
  if (i.app === 'jvm' && !i.limitCpu) options.push(`-XX:ActiveProcessorCount=${cpus}`);

  const floored = i.offHeapMb !== null && withMargin(i.offHeapMb) < RESERVE_FLOOR[i.app];
  const warnings: Warning[] = [];
  const warn = (when: boolean, w: Warning) => { if (when) warnings.push(w); };
  if (short) warnings.push({ id: 'memory-short', mb: up(wanted + reserve(i, wanted), 64) });
  warn(live !== null && heapMb < live * 1.5, { id: 'live-tight' });
  warn(floored, { id: 'reserve-floor', mb: RESERVE_FLOOR[i.app] });
  warn(i.limitCpu && cpus === 1 && i.priority !== 'latency', { id: 'one-cpu' });
  // Without a limit the JVM still gets ActiveProcessorCount=1, and with it Serial; native gets nothing.
  warn(cpus === 1 && i.priority === 'latency' && (i.app === 'jvm' || i.limitCpu), { id: 'one-cpu-latency' });
  warn(i.limitCpu && i.cpu < 1, { id: 'cpu-throttled' });
  warn(collector === 'serial' && heapMb > 4096, { id: 'serial-big-heap' });
  warn(collector === 'zgc', { id: 'zgc-memory' });
  warn(i.app === 'jvm', { id: 'collector-set' });
  warn(live === null || i.offHeapMb === null, { id: 'no-measurements' });
  warn(i.waits, { id: 'waits' });

  // A heap cut to what fits no longer comes from the measurement.
  const heapOrigin: Origin = live === null || short ? 'ours' : 'measured';
  const reserveOrigin: Origin = i.offHeapMb === null || floored ? 'ours' : 'measured';
  return {
    ok: true, heapMb, reserveMb, limitMb, cpus, collector, collectorWhy: why, options, warnings,
    origins: {
      heap: heapOrigin,
      reserve: reserveOrigin,
      // The sum of the two: measured only when both are.
      limit: heapOrigin === 'measured' && reserveOrigin === 'measured' ? 'measured' : 'ours',
      collector: why === 'footprint' || why === 'latency-g1' || why === 'latency-one-cpu' ? 'ours' : 'guide',
    },
  };
}
