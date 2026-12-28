import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS } from '../../src/embed/params';
import type { Params } from '../../src/engine/types';
import { simulate } from '../../src/engine/simulate';
import { scenarioFor } from '../../src/scenarios';

/** 32-bit FNV-1a, fed piece by piece. */
function fnv1a(text: string, h = 0x811c9dc5): number {
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** Everything simulate returns, with no rounding: every lane field, and every 7th sample with all its methods. */
function fingerprint(p: Params): number {
  const { lanes, ...rest } = simulate(scenarioFor('orders', p.itemTypes), p);
  let h = fnv1a(JSON.stringify(rest));
  for (const { samples, ...lane } of lanes) {
    h = fnv1a(JSON.stringify(lane), h);
    for (let i = 0; i < samples.length; i += 7) h = fnv1a(JSON.stringify(samples[i]), h);
  }
  return h;
}

const CASES: Partial<Params>[] = [
  {},
  { gc: 'zgc', load: 100000, itemTypes: 3 },
  { gc: 'g1', cores: 2, itemTypes: 3, inlining: false, ioMs: 50, load: 5000 },
  { gc: 'parallel', tieredStopAtLevel: 1, threads: 'virtual', ioMs: 50 },
  { gc: 'serial', cores: 1, tieredCompilation: false, itemTypes: 1, aotCache: 'rejected' },
];
// recorded from the code before the simulation was made faster
const EXPECTED = [2206492588, 1870293704, 1293448787, 4173188496, 3099271657];

describe('simulate before it was made faster', () => {
  it.each(CASES.map((c, i) => [i, c] as const))('case %i is bit for bit the same', (i, c) => {
    expect(fingerprint({ ...DEFAULT_PARAMS, ...c })).toBe(EXPECTED[i]);
  });
});
