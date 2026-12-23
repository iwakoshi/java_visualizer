import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS } from '../../src/embed/params';
import { simulate } from '../../src/engine/simulate';
import { SCENARIOS } from '../../src/scenarios';
import type { Params } from '../../src/engine/types';

/** 32-bit FNV-1a. */
function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/**
 * What the JIT details phase must not change: the events (but the new deopt `reason`) and what the samples hold
 * (every 10th one), leaving out the anonymous methods.
 */
function fingerprint(p: Params): number {
  const lanes = simulate(SCENARIOS.orders, p).lanes.map(({ events, samples }) => ({
    events: events.map((e) => {
      const { reason: _, ...data } = e.data;
      return { ...e, data };
    }),
    samples: samples.filter((_, i) => i % 10 === 0).map(({ t, cpuRps, liveRps, cpuUs, compilingThreads, heap, gc, methods }) => ({
      t, cpuRps, liveRps, cpuUs, compilingThreads, heap, gc,
      methods: methods.filter((m) => !m.id.startsWith('anon-')),
    })),
  }));
  return fnv1a(JSON.stringify(lanes, (_, v) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v)));
}

const CASES: Partial<Params>[] = [
  {},
  { gc: 'serial', ramGb: 1, load: 20000 },
  { cores: 1, tieredCompilation: false },
  { tieredStopAtLevel: 1 },
];
// recorded from the code before the JIT details phase
const EXPECTED = [3970134088, 820740738, 659768477, 1585488824];

describe('output before the JIT details phase', () => {
  it.each(CASES.map((c, i) => [i, c] as const))('case %i is unchanged (rule 1)', (i, c) => {
    expect(fingerprint({ ...DEFAULT_PARAMS, ...c })).toBe(EXPECTED[i]);
  }, 15000);
});
