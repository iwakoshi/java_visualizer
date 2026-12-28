import { activeProcessorCount, resolveCollector } from '../flags/rules';
import type { Collector, GcStep, HeapSample, LaneId, LaneSample, MethodState, Params, Scenario, TimelineEvent } from './types';
import { ALLOC_PER_REQUEST_KB, COST_US, GC_CONC_CPU_SHARE, MIN_APP_CPUS, SIM_STEP_MS } from './constants';
import { createGc, startAllocMb } from './gc';
import { createMethodLog } from './methodLog';
import { poolCapacityRps } from './threads';

/** Capacity fields of a sample; see LaneSample. */
type Limits = Pick<LaneSample, 'cpuRps' | 'liveRps' | 'cpuUs'>;

export interface ThroughputSample<N extends number = number> extends Limits {
  t: number;
  rps: number;
  methods: MethodState[];
  compilingThreads: N;
  heap: HeapSample;
  gc: GcStep;
}

/** The GC side of a lane's throughput loop, shared by runJit and runNative (spec 2026-12-18-gc-phase §7.2.1). */
export interface GcLoop {
  collector: Collector;
  /** gc.* events, sorted by t; the caller drops those past the end of the run. */
  events: TimelineEvent[];
  /** Sample fields before readyMs: the heap seeded from the startup allocation, no capacity, no GC cost. */
  idle(): Limits & { heap: HeapSample; gc: GcStep };
  /**
   * One step from readyMs on. App CPUs lose the busy concurrent GC threads (floor MIN_APP_CPUS); capacity loses the
   * paused share of the step and the barrier; the platform thread pool caps the result (not reduced by concurrent GC
   * or barriers); served = min(load, capacity) allocates into the heap.
   * Ruling (task 4): the barrier is paid only on the served share of capacity, so a near-idle app pays almost none
   * (rule 8); under saturation it is the full barrier. `gc.barrier` in the result is the share actually applied.
   * `requestUs`: CPU µs per request (usPerRequest).
   */
  step(t: number, appCpus: number, requestUs: number): Limits & { rps: number; served: number; heap: HeapSample; gc: GcStep };
}

export function createGcLoop(lane: LaneId, p: Params): GcLoop {
  const { collector } = resolveCollector(lane, p);
  const model = createGc(lane, collector, p, startAllocMb(lane, p));
  const mbPerRequest = ALLOC_PER_REQUEST_KB / 1024;
  return {
    collector,
    events: model.events,
    idle: () => ({ cpuRps: 0, liveRps: 0, cpuUs: 0, heap: model.heap(), gc: { pausedMs: 0, stalledMs: 0, concurrentThreads: 0, barrier: 0 } }),
    step(t, appCpus, requestUs) {
      const heap = model.heap();
      const g = model.step(t);
      const cpus = Math.max(MIN_APP_CPUS, appCpus - g.concurrentThreads * GC_CONC_CPU_SHARE);
      const cpuUs = 1e6 / capacityRps(requestUs, 1);
      const poolRps = poolCapacityRps(p, cpuUs);
      const capacity = capacityRps(requestUs, cpus);
      /** Limits while the app runs for `share` of the step. */
      const limitsAt = (share: number) => {
        const running = capacity * share;
        const pool = poolRps === Infinity ? Infinity : poolRps * share;   // Infinity × 0 is NaN
        const barrier = running > 0 ? g.barrier * Math.min(1, Math.min(p.load, pool) / running) : 0;
        const cpu = running * (1 - barrier);
        return { cpu, rps: Math.min(cpu, pool), barrier };
      };
      const { cpu: cpuRps, rps, barrier } = limitsAt(Math.max(0, 1 - g.pausedMs / SIM_STEP_MS));
      const liveRps = limitsAt(1).rps;
      const served = Math.min(p.load, rps);
      model.allocate(t, served * (SIM_STEP_MS / 1000) * mbPerRequest);
      return { rps, cpuRps, liveRps, cpuUs, served, heap, gc: { pausedMs: g.pausedMs, stalledMs: g.stalledMs, concurrentThreads: g.concurrentThreads, barrier } };
    },
  };
}

/**
 * CPU µs one request costs: Σ(callsPerRequest · cost per call in µs · factor). Methods missing from the map count 1
 * call; the factor is 1 when `factorOf` is omitted. It walks every method: the lanes keep the result while the tiers
 * and the factors stay the same.
 */
export function usPerRequest(
  methods: MethodState[], callsPerRequest: Map<string, number>, factorOf: (m: MethodState) => number = () => 1,
): number {
  let us = 0;
  for (const m of methods) us += (callsPerRequest.get(m.id) ?? 1) * COST_US[m.tier] * factorOf(m);
  return us;
}

/** Requests/s that `appCpus` can serve when one costs `requestUs` µs of CPU. */
export const capacityRps = (requestUs: number, appCpus: number): number =>
  (requestUs > 0 ? (appCpus * 1e6) / requestUs : 0);

/** Ids of every method the JIT/AOT model tracks: the scenario's hot methods, then the anonymous ones. */
export function methodIds(s: Scenario): string[] {
  return [
    ...s.hotMethods.map((m) => m.id),
    ...Array.from({ length: s.anonymousHotMethods }, (_, i) => `anon-${i}`),
  ];
}

export const callsPerRequestMap = (s: Scenario): Map<string, number> =>
  new Map(s.hotMethods.map((m) => [m.id, m.callsPerRequest]));

/** Native lane: every method is AOT machine code from the start; no JIT, all CPUs serve the app; Serial GC. */
export function runNative(s: Scenario, p: Params, readyMs: number, runEndMs: number):
  { samples: ThroughputSample<0>[]; gcEvents: TimelineEvent[]; collector: Collector } {
  const methods: MethodState[] = methodIds(s).map((id) => ({ id, tier: 'aot', invocations: 0, compiling: false, profiled: false }));
  const calls = callsPerRequestMap(s);
  const requestUs = usPerRequest(methods, calls);   // the tiers never change
  const apc = activeProcessorCount(p);
  const gc = createGcLoop('native', p);
  const samples: ThroughputSample<0>[] = [];
  const log = createMethodLog(methods, Math.floor(runEndMs / SIM_STEP_MS) + 1);
  const perRequest = methods.map((m) => calls.get(m.id) ?? 1);
  for (let i = 0; i * SIM_STEP_MS <= runEndMs; i++) {
    const t = i * SIM_STEP_MS;
    const methodsNow = log.record();
    if (t < readyMs) {
      samples.push({ t, rps: 0, get methods() { return methodsNow(); }, compilingThreads: 0, ...gc.idle() });
      continue;
    }
    const { served, ...step } = gc.step(t, apc, requestUs);
    samples.push({ t, get methods() { return methodsNow(); }, compilingThreads: 0, ...step });
    for (let k = 0; k < methods.length; k++) methods[k].invocations += served * perRequest[k] * (SIM_STEP_MS / 1000);
  }
  return { samples, gcEvents: gc.events.filter((e) => e.t <= runEndMs), collector: gc.collector };
}
