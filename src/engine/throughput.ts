import { activeProcessorCount } from '../flags/rules';
import type { MethodState, Params, Scenario } from './types';
import { COST_US, SIM_STEP_MS } from './constants';

export interface ThroughputSample<C extends number = number> {
  t: number;
  rps: number;
  methods: MethodState[];
  compilingThreads: C;
}

/** Requests/s the app can serve: appCpus · 1e6 / Σ(callsPerRequest · cost per call in µs). Methods missing from the map count 1 call. */
export function capacityRps(methods: MethodState[], callsPerRequest: Map<string, number>, appCpus: number): number {
  let usPerRequest = 0;
  for (const m of methods) usPerRequest += (callsPerRequest.get(m.id) ?? 1) * COST_US[m.tier];
  return usPerRequest > 0 ? (appCpus * 1e6) / usPerRequest : 0;
}

/** Ids of every method the JIT/AOT model tracks: the scenario's hot methods, then the anonymous ones. */
export function methodIds(s: Scenario): string[] {
  return [
    ...s.hotMethods.map((m) => m.id),
    ...Array.from({ length: s.anonymousHotMethods }, (_, i) => `anon-${i}`),
  ];
}

export const callsPerRequestMap = (s: Scenario): Map<string, number> =>
  new Map(s.hotMethods.map((m) => [m.id, m.callsPerRequest]));

/** Native lane: every method is AOT machine code from the start; no JIT, all CPUs serve the app. */
export function runNative(s: Scenario, p: Params, readyMs: number, runEndMs: number): { samples: ThroughputSample<0>[] } {
  const methods: MethodState[] = methodIds(s).map((id) => ({ id, tier: 'aot', invocations: 0, compiling: false, profiled: false }));
  const calls = callsPerRequestMap(s);
  const capacity = capacityRps(methods, calls, activeProcessorCount(p));
  const samples: ThroughputSample<0>[] = [];
  for (let i = 0; i * SIM_STEP_MS <= runEndMs; i++) {
    const t = i * SIM_STEP_MS;
    const running = t >= readyMs;
    samples.push({ t, rps: running ? capacity : 0, methods: methods.map((m) => ({ ...m })), compilingThreads: 0 });
    if (running) {
      const served = Math.min(p.load, capacity);
      for (const m of methods) m.invocations += served * (calls.get(m.id) ?? 1) * (SIM_STEP_MS / 1000);
    }
  }
  return { samples };
}
