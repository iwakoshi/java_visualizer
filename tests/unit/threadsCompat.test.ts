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

/** What the threads phase must not change: everything but the later `safepointMs` and deopt `reason` in event data. */
function fingerprint(p: Params): number {
  const lanes = simulate(SCENARIOS.orders, p).lanes.map(({ readyMs, segments, events, throughput }) => ({
    readyMs,
    segments,
    events: events.map((e) => {
      const { safepointMs: _, reason: __, ...data } = e.data;
      return { ...e, data };
    }),
    throughput,
  }));
  return fnv1a(JSON.stringify(lanes, (_, v) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v)));
}

const CASES: Partial<Params>[] = [
  {},
  { gc: 'serial', ramGb: 1, load: 20000 },
  { gc: 'zgc', cores: 2, load: 100000 },
  { tieredCompilation: false, cores: 1 },
];
// recorded from the code before the threads phase
const EXPECTED = [3132408644, 3536741606, 1965441810, 4119000092];

describe('output before the threads phase', () => {
  it.each(CASES.map((c, i) => [i, c] as const))('case %i is unchanged (rule 1)', (i, c) => {
    expect(fingerprint({ ...DEFAULT_PARAMS, ...c })).toBe(EXPECTED[i]);
  }, 15000);
});
