import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS } from '../../src/embed/params';
import { brokenBet, costFactor, costFactorsAt, reachesC2, typesSeen } from '../../src/engine/bets';
import { COST_US, NO_INLINE_C2_FACTOR, THIRD_TYPE_FACTOR } from '../../src/engine/constants';
import { simulate } from '../../src/engine/simulate';
import type { LaneId, LaneSample, LaneTimeline, Params, Tier, Timeline } from '../../src/engine/types';
import { SCENARIOS } from '../../src/scenarios';

const TOTAL = 'PriceCalculator.total';
const JVM = ['traditional', 'traditional-aot', 'quarkus-jvm'] as const;
const c2 = SCENARIOS.orders.hotMethods.find((m) => m.id === TOTAL)!.c2!;

const run = (p: Partial<Params>): Timeline => simulate(SCENARIOS.orders, { ...DEFAULT_PARAMS, ...p });
const cache = new Map<string, Timeline>();
function lane(id: LaneId, p: Partial<Params>): LaneTimeline {
  const key = JSON.stringify({ ...DEFAULT_PARAMS, ...p });
  if (!cache.has(key)) cache.set(key, run(p));
  return cache.get(key)!.lanes.find((l) => l.lane === id)!;
}

const tierOfTotal = (x: LaneSample) => x.methods.find((m) => m.id === TOTAL)!.tier;
const deopts = (id: LaneId, p: Partial<Params>) => lane(id, p).events
  .filter((e) => e.kind === 'jit.deopt' && e.data.method === TOTAL).map((e) => [e.t, e.data.reason]);
/** CPU µs per request at the end of the run, with `total` back in tier 4. */
function cost(id: LaneId, p: Partial<Params>): number {
  const last = lane(id, p).samples.at(-1)!;
  expect(tierOfTotal(last)).toBe(4);
  return last.cpuUs;
}
function meanRps(id: LaneId, p: Partial<Params>): number {
  const xs = lane(id, p).samples.filter((x) => x.t >= 100000 && x.t <= 120000);
  return xs.reduce((a, x) => a + x.rps, 0) / xs.length;
}

describe('rules of the bets', () => {
  it('reachesC2: not when tiered compilation stops at level 1', () => {
    expect(reachesC2({ tieredCompilation: true, tieredStopAtLevel: 4 })).toBe(true);
    expect(reachesC2({ tieredCompilation: true, tieredStopAtLevel: 1 })).toBe(false);
    expect(reachesC2({ tieredCompilation: false, tieredStopAtLevel: 1 })).toBe(true);
  });
  it('costFactorsAt: the same function until another type arrives, so callers can keep what they computed with it', () => {
    const at = costFactorsAt(SCENARIOS.orders, { ...DEFAULT_PARAMS, itemTypes: 3 });
    expect(at(39950)).toBe(at(0));
    expect(at(80000)).not.toBe(at(79950));
    expect(at(120000)).toBe(at(80000));
  });

  it('typesSeen: types arrive at 0, 40 and 80 s, up to itemTypes', () => {
    const seen = (itemTypes: 1 | 2 | 3) => [0, 39999, 40000, 79999, 80000].map((t) => typesSeen(c2, { itemTypes }, t));
    expect(seen(1)).toEqual([1, 1, 1, 1, 1]);
    expect(seen(2)).toEqual([1, 1, 2, 2, 2]);
    expect(seen(3)).toEqual([1, 1, 2, 2, 3]);
  });
  it('brokenBet: one reason per arriving type (rules 2 and 3)', () => {
    const on = { inlining: true }, off = { inlining: false };
    expect(brokenBet(1, 1, on)).toBeNull();
    expect(brokenBet(1, 2, on)).toBe('class_check');
    expect(brokenBet(1, 2, off)).toBe('class_check');
    expect(brokenBet(2, 3, on)).toBe('bimorphic_or_optimized_type_check');
    expect(brokenBet(2, 3, off)).toBeNull();
    expect(brokenBet(3, 3, on)).toBeNull();
  });
  it('cost per call: C2 inlined < C2 without inlining < C1 < interpreter (rule 8)', () => {
    const c2Off = COST_US[4] * NO_INLINE_C2_FACTOR;
    expect(COST_US[4]).toBeLessThan(c2Off);
    expect(c2Off).toBeLessThan(COST_US[1]);
    expect(COST_US[3]).toBeLessThan(COST_US[0]);
  });
  it('costFactor: the third type weighs on the virtual call in any tier and on the method in tier 4', () => {
    const facts = { id: TOTAL, c2 };
    const on = { ...DEFAULT_PARAMS, itemTypes: 3 as const };
    expect(costFactor('Item.price', 0, facts, 3, on)).toBe(THIRD_TYPE_FACTOR);
    expect(costFactor('Item.price', 4, facts, 3, on)).toBe(THIRD_TYPE_FACTOR);
    expect(costFactor(TOTAL, 4, facts, 3, on)).toBe(THIRD_TYPE_FACTOR);
    expect(costFactor(TOTAL, 3, facts, 3, on)).toBe(1);
    expect(costFactor('anon-0', 4, facts, 3, on)).toBe(1);
    expect(costFactor('Item.price', 4, facts, 2, on)).toBe(1);
    expect(costFactor('Item.price', 4, null, 3, on)).toBe(1);
    const off = { ...on, inlining: false };
    expect(costFactor('anon-0', 4, facts, 3, off)).toBe(NO_INLINE_C2_FACTOR);
    expect(costFactor('Item.price', 3, facts, 3, off)).toBe(1);
    expect(costFactor('Item.price', 1, facts, 3, { ...on, tieredStopAtLevel: 1 })).toBe(1);
  });
  it('the facts match the real bytecode', () => {
    const { instructions } = SCENARIOS.orders.bytecode.find((b) => b.className.endsWith('PriceCalculator') && b.method === 'total')!;
    const last = instructions.at(-1)!;
    expect(last.text).toBe('lreturn');   // one byte
    expect(c2.bytes).toBe(last.offset + 1);
  });
});

describe('the engine with the bets', () => {
  it.each(JVM)('%s: 0, 1 and 2 deopts with 1, 2 and 3 types (rules 2 and 3)', (id) => {
    const first = [40000, 'class_check'], second = [80000, 'bimorphic_or_optimized_type_check'];
    expect(deopts(id, { itemTypes: 1 })).toEqual([]);
    expect(deopts(id, {})).toEqual([first]);
    expect(deopts(id, { itemTypes: 3 })).toEqual([first, second]);
    expect(deopts(id, { itemTypes: 3, inlining: false })).toEqual([first]);
    expect(deopts(id, { itemTypes: 3, tieredStopAtLevel: 1 })).toEqual([]);
  }, 15000);
  it('C2 code finished after a type arrived already knows it (rule 4, Review Focus 2 and 3)', () => {
    expect(deopts('quarkus-jvm', { load: 100 })).toEqual([]);
    expect(deopts('quarkus-jvm', { load: 100, itemTypes: 3 })).toEqual([[80000, 'bimorphic_or_optimized_type_check']]);
    expect(deopts('traditional', { beans: 2000 })).toEqual([]);
  }, 15000);
  it('with 1 CPU the third type arrives before the recompile: one deopt (Review Focus 1)', () => {
    expect(deopts('quarkus-jvm', { cores: 1, itemTypes: 3 })).toEqual([[40000, 'class_check']]);
  }, 15000);
  it.each(JVM)('%s: warm cost per request (rules 5 to 8)', (id) => {
    expect(cost(id, {})).toBeCloseTo(67, 6);
    expect(cost(id, { itemTypes: 1 })).toBeCloseTo(67, 6);
    expect(cost(id, { itemTypes: 3 })).toBeCloseTo(77.32, 6);
    for (const itemTypes of [1, 2, 3] as const) expect(cost(id, { itemTypes, inlining: false })).toBeCloseTo(160.8, 6);
  }, 15000);
  it.each(JVM)('%s: the cost never rises when C2 finishes recompiling total with 3 types (rule 6)', (id) => {
    const xs = lane(id, { itemTypes: 3 }).samples.filter((x) => x.t > 80000);
    const compiled = xs.slice(xs.findIndex((x) => tierOfTotal(x) !== 0));
    expect(tierOfTotal(xs[0])).toBe(0);
    expect(tierOfTotal(compiled[0])).not.toBe(4);
    expect(tierOfTotal(compiled.at(-1)!)).toBe(4);
    expect(compiled.filter((x, i) => i > 0 && x.cpuUs > compiled[i - 1].cpuUs)).toEqual([]);
  }, 15000);
  it.each(JVM)('%s: with 3 types the default throughput ends 10% to 16% lower (rule 6)', (id) => {
    const drop = 1 - meanRps(id, { itemTypes: 3 }) / meanRps(id, {});
    expect(drop).toBeGreaterThanOrEqual(0.10);
    expect(drop).toBeLessThanOrEqual(0.16);
  }, 15000);
  it('native is identical whatever the types and inlining (rule 9)', () => {
    const ref = lane('native', {}).samples;
    for (const p of [{ itemTypes: 1 }, { itemTypes: 3 }, { itemTypes: 3, inlining: false }] as const) {
      expect(lane('native', p).samples).toEqual(ref);
    }
  }, 15000);
  it('stopAt=1 ignores both settings (Review Focus 4)', () => {
    for (const id of JVM) {
      expect(lane(id, { tieredStopAtLevel: 1, itemTypes: 3, inlining: false }).samples)
        .toEqual(lane(id, { tieredStopAtLevel: 1 }).samples);
    }
  }, 15000);
  it('inlining events match the settings (rule 11)', () => {
    for (const id of JVM) {
      const off = lane(id, { itemTypes: 3, inlining: false }).events;
      expect(off.filter((e) => e.kind === 'jit.inline' || 'escapeAnalysis' in e.data)).toEqual([]);

      const on = lane(id, { itemTypes: 3 }).events;
      const recompiled = on.filter((e) => e.kind === 'jit.compiled' && e.data.method === TOTAL && e.data.tier === 4 && e.t > 80000);
      expect(recompiled).toHaveLength(1);
      expect(recompiled[0].data.escapeAnalysis).toBe(true);
      expect(on.filter((e) => e.kind === 'jit.inline' && e.t === recompiled[0].t)).toEqual([]);
    }
  }, 15000);
  it('without inlining the warm-up segments name the tier with the largest cost share, factors included', () => {
    const p = { inlining: false };
    const params: Params = { ...DEFAULT_PARAMS, ...p };
    const calls = new Map(SCENARIOS.orders.hotMethods.map((m) => [m.id, m.callsPerRequest]));
    const wrong: string[] = [];
    for (const id of JVM) {
      const { samples, segments, readyMs } = lane(id, p);
      for (const seg of segments.filter((x) => x.label && x.label !== 'warm')) {
        for (const x of samples.filter(({ t }) => t >= readyMs && t >= seg.start && t < seg.end)) {
          const share = { interp: 0, c1: 0, c2: 0 };
          for (const m of x.methods) {
            const tier = m.tier as Tier;
            share[tier === 0 ? 'interp' : tier === 4 ? 'c2' : 'c1'] += (calls.get(m.id) ?? 1) * COST_US[tier]
              * costFactor(m.id, tier, { id: TOTAL, c2 }, typesSeen(c2, params, x.t), params);
          }
          if (share[seg.label as keyof typeof share] < Math.max(...Object.values(share)) - 1e-9) wrong.push(`${id} ${seg.label} at ${x.t}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  }, 15000);
  it('is deterministic (rule 12)', () => {
    expect(run({ itemTypes: 3 })).toEqual(run({ itemTypes: 3 }));
  }, 15000);
});
