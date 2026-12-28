import { describe, expect, it } from 'vitest';
import { runJit } from '../../src/engine/jit';
import { capacityRps, runNative, usPerRequest } from '../../src/engine/throughput';
import { buildLane } from '../../src/engine/startup';
import { RUN_END_MS, SIM_STEP_MS } from '../../src/engine/constants';
import { SCENARIOS } from '../../src/scenarios';
import type { LaneId, MethodState, Params } from '../../src/engine/types';

const s = SCENARIOS.orders;
const base: Params = { cores: 4, containerCpuLimit: null, beans: 50, load: 1000, tieredCompilation: true, tieredStopAtLevel: 4, itemTypes: 2, inlining: true, gc: 'default', ramGb: 2, aotCache: 'accepted', threads: 'platform', ioMs: 0 };

type Sample = { t: number; rps: number; methods: MethodState[] };

function samples(lane: LaneId, p: Partial<Params> = {}): Sample[] {
  const params = { ...base, ...p };
  const readyMs = buildLane(lane, s, params).readyMs;
  return lane === 'native'
    ? runNative(s, params, readyMs, RUN_END_MS).samples
    : runJit(lane, s, params, readyMs, RUN_END_MS).samples;
}

/** rps of the sample at time t (samples are on a SIM_STEP_MS grid starting at 0). */
const rpsAt = (xs: Sample[], t: number): number => xs[Math.round(t / SIM_STEP_MS)].rps;

const peak = (xs: Sample[]): number => {
  const w = xs.filter((x) => x.t >= 100000 && x.t <= 120000);
  return w.reduce((a, x) => a + x.rps, 0) / w.length;
};

const timeTo90 = (xs: Sample[]): number => {
  const target = 0.9 * peak(xs);
  const hit = xs.find((x) => x.rps >= target);
  return hit ? hit.t : Infinity;
};

/**
 * There is t where native beats quarkus-jvm and a later t' where quarkus-jvm beats native,
 * comparing only once both lanes are ready (start-up order alone must not satisfy the rule).
 */
function crosses(p: Partial<Params> = {}): boolean {
  const params = { ...base, ...p };
  const bothReady = Math.max(buildLane('native', s, params).readyMs, buildLane('quarkus-jvm', s, params).readyMs);
  const n = samples('native', p), q = samples('quarkus-jvm', p);
  const first = n.findIndex((x, i) => x.t >= bothReady && q[i].rps > 0 && x.rps > q[i].rps);
  if (first < 0) return false;
  return q.some((x, i) => i > first && x.rps > n[i].rps);
}

describe('sample grid', () => {
  it('samples every SIM_STEP_MS from 0 to RUN_END_MS, rps 0 before readyMs', () => {
    for (const lane of ['traditional', 'quarkus-jvm', 'native'] as const) {
      const xs = samples(lane);
      const readyMs = buildLane(lane, s, base).readyMs;
      expect(xs[0].t).toBe(0);
      expect(xs[xs.length - 1].t).toBe(RUN_END_MS);
      xs.forEach((x, i) => expect(x.t).toBe(i * SIM_STEP_MS));
      expect(xs.filter((x) => x.t < readyMs).every((x) => x.rps === 0)).toBe(true);
      expect(rpsAt(xs, Math.ceil(readyMs / SIM_STEP_MS) * SIM_STEP_MS)).toBeGreaterThan(0);
    }
  });
});

describe('capacityRps', () => {
  it('is appCpus * 1e6 / Σ(callsPerRequest * cost), anonymous methods counting 1 call', () => {
    const methods: MethodState[] = [
      { id: 'a', tier: 0, invocations: 0, compiling: false, profiled: false },   // 2 calls × 10 µs
      { id: 'anon-0', tier: 4, invocations: 0, compiling: false, profiled: false }, // 1 call × 1 µs
    ];
    const us = usPerRequest(methods, new Map([['a', 2]]));
    expect(us).toBe(21);
    expect(usPerRequest(methods, new Map([['a', 2]]), (m) => (m.id === 'a' ? 3 : 1))).toBe(61);
    expect(capacityRps(us, 2)).toBeCloseTo((2 * 1e6) / 21, 6);
    expect(capacityRps(0, 2)).toBe(0);
  });
});

describe('§6.5 rules', () => {
  it('fewer cores → slower warm-up (quarkus-jvm)', () => {
    expect(timeTo90(samples('quarkus-jvm', { cores: 2 }))).toBeGreaterThan(timeTo90(samples('quarkus-jvm', { cores: 8 })));
  });

  it('more load → thresholds reached sooner → shorter warm-up', () => {
    expect(timeTo90(samples('quarkus-jvm', { load: 200 }))).toBeGreaterThan(timeTo90(samples('quarkus-jvm', { load: 5000 })));
  });

  it('TieredStopAtLevel=1 warms faster but peaks lower', () => {
    const c1 = samples('quarkus-jvm', { tieredStopAtLevel: 1 });
    const c2 = samples('quarkus-jvm', { tieredStopAtLevel: 4 });
    expect(timeTo90(c1)).toBeLessThan(timeTo90(c2));
    expect(peak(c1)).toBeLessThan(peak(c2));
  });

  it('JIT flags do not affect the native lane', () => {
    const ref = samples('native');
    for (const p of [
      { tieredCompilation: false }, { tieredStopAtLevel: 1 as const },
      { tieredCompilation: false, tieredStopAtLevel: 1 as const },
    ]) {
      expect(samples('native', p)).toEqual(ref);
    }
  }, 15000);   // four full native runs and deep equality: slow when the whole suite runs in parallel

  it('native peak is 15–25% below the warmed JIT', () => {
    const ratio = peak(samples('native')) / peak(samples('quarkus-jvm'));
    expect(ratio).toBeGreaterThanOrEqual(0.75);
    expect(ratio).toBeLessThanOrEqual(0.85);
  });

  it('native and quarkus-jvm curves cross: native first, JIT later', () => {
    expect(crosses()).toBe(true);
  });

  it('traditional and quarkus-jvm reach the same peak (< 2% apart)', () => {
    const t = peak(samples('traditional')), q = peak(samples('quarkus-jvm'));
    expect(Math.abs(t - q) / q).toBeLessThan(0.02);
  });
});

describe('JIT events', () => {
  const run = runJit('quarkus-jvm', s, base, buildLane('quarkus-jvm', s, base).readyMs, RUN_END_MS);
  const ofTotal = run.events.filter((e) => e.data.method === 'PriceCalculator.total');

  it('deopts PriceCalculator.total after the call site turns polymorphic, then recompiles to tier 4', () => {
    const deopt = ofTotal.find((e) => e.kind === 'jit.deopt');
    expect(deopt).toBeDefined();
    expect(deopt!.t).toBeGreaterThanOrEqual(40000);
    expect(ofTotal.some((e) => e.kind === 'jit.compiled' && e.data.tier === 4 && e.t > deopt!.t)).toBe(true);
  });

  it('emits jit.inline of Item.price when PriceCalculator.total reaches tier 4', () => {
    expect(ofTotal.some((e) => e.kind === 'jit.inline' && e.data.inlined === 'Item.price')).toBe(true);
  });

  it('events are run-phase engine events of the lane, sorted by t', () => {
    expect(run.events.length).toBeGreaterThan(0);
    expect(run.events.every((e) => e.lane === 'quarkus-jvm' && e.phase === 'run' && e.block === 'engine')).toBe(true);
    run.events.forEach((e, i) => { if (i > 0) expect(e.t).toBeGreaterThanOrEqual(run.events[i - 1].t); });
  });

  it('is deterministic', () => {
    const again = runJit('quarkus-jvm', s, base, buildLane('quarkus-jvm', s, base).readyMs, RUN_END_MS);
    expect(again).toEqual(run);
  });
});

describe('Review Focus 2: extreme settings', () => {
  const combos: Partial<Params>[] = [];
  for (const cores of [1, 256]) for (const containerCpuLimit of [null, 0.5]) for (const beans of [1, 2000]) for (const load of [1, 100000]) {
    combos.push({ cores, containerCpuLimit, beans, load });
  }

  it.each(combos)('finite, non-negative rps for %o', (p) => {
    for (const lane of ['traditional', 'quarkus-jvm', 'native'] as const) {
      expect(samples(lane, p).every((x) => Number.isFinite(x.rps) && x.rps >= 0)).toBe(true);
    }
  });

  it.each(combos.filter((p) => p.load! >= 1000))('native still crosses quarkus-jvm for %o', (p) => {
    expect(crosses(p)).toBe(true);
  });
});

const firstTier4 = (xs: Sample[], id: string): number =>
  xs.find((x) => x.methods.find((m) => m.id === id)!.tier === 4)!.t;

describe('AOT cache profile (JEP 515)', () => {
  it('profiled methods reach C2 earlier than on the traditional lane, through tier 2', () => {
    const aot = samples('traditional-aot'), tr = samples('traditional');
    expect(firstTier4(aot, 'PriceCalculator.total')).toBeLessThan(firstTier4(tr, 'PriceCalculator.total'));
    expect(aot.some((x) => x.methods.some((m) => m.tier === 2))).toBe(true);
    expect(aot.some((x) => x.methods.some((m) => m.tier === 3 && m.profiled))).toBe(false);
  });
  it('same peak as traditional (within 2%)', () => {
    expect(Math.abs(peak(samples('traditional-aot')) / peak(samples('traditional')) - 1)).toBeLessThan(0.02);
  });
  it('rejected cache: JIT samples equal to the traditional lane', () => {
    expect(samples('traditional-aot', { aotCache: 'rejected' })).toEqual(samples('traditional'));
  });
  it('TieredStopAtLevel=1 or -TieredCompilation: no profile effect, equal to traditional', () => {
    // the cache still speeds up start-up, so both lanes run the JIT from the same ready time
    for (const p of [{ tieredStopAtLevel: 1 as const }, { tieredCompilation: false }]) {
      const params = { ...base, ...p };
      const readyMs = buildLane('traditional-aot', s, params).readyMs;
      // JIT state only: the accepted cache seeds a smaller startup heap, so GC timing (and rps) may differ
      const jitState = (lane: 'traditional' | 'traditional-aot') =>
        runJit(lane, s, params, readyMs, RUN_END_MS).samples.map(({ t, methods, compilingThreads }) => ({ t, methods, compilingThreads }));
      expect(jitState('traditional-aot')).toEqual(jitState('traditional'));
    }
  }, 15000);
  it('after the deopt a method recompiles without the profile (tier 3)', () => {
    const xs = samples('traditional-aot');
    const tier = (x: Sample) => x.methods.find((m) => m.id === 'PriceCalculator.total')!.tier;
    const deoptAt = xs.findIndex((x, i) => i > 0 && tier(xs[i - 1]) === 4 && tier(x) === 0);
    expect(deoptAt).toBeGreaterThan(0);
    expect(xs.slice(deoptAt).some((x) => tier(x) === 3)).toBe(true);
  });
});
