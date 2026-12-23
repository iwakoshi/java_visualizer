import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS } from '../../src/embed/params';
import { simulate } from '../../src/engine/simulate';
import { inFlight, poolCapacityRps, poolCeilingRps } from '../../src/engine/threads';
import { SCENARIOS } from '../../src/scenarios';
import type { LaneId, LaneTimeline, Params, Timeline } from '../../src/engine/types';

const cache = new Map<string, Timeline>();
function sim(over: Partial<Params> = {}): Timeline {
  const key = JSON.stringify(over);
  if (!cache.has(key)) cache.set(key, simulate(SCENARIOS.orders, { ...DEFAULT_PARAMS, ...over }));
  return cache.get(key)!;
}
const laneOf = (tl: Timeline, id: LaneId): LaneTimeline => tl.lanes.find((l) => l.lane === id)!;
/** Path and values of the first difference, null when equal. Exact (Object.is); toEqual on whole timelines takes seconds. */
function firstDifference(a: unknown, b: unknown, path: string): string | null {
  if (Object.is(a, b)) return null;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return `${path}: ${String(a)} vs ${String(b)}`;
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  const keys = Object.keys(x), others = Object.keys(y);
  for (const k of keys) {
    const diff = k in y ? firstDifference(x[k], y[k], `${path}.${k}`) : `${path}.${k}: missing on the right`;
    if (diff) return diff;
  }
  return others.length === keys.length ? null : `${path}: ${keys.length} vs ${others.length} entries`;
}
function expectSameLanes(a: Timeline, b: Timeline, fields: ('samples' | 'events' | 'throughput')[]) {
  expect(b.lanes.length).toBe(a.lanes.length);
  a.lanes.forEach((l, i) => {
    for (const f of fields) {
      expect(l[f].length, `${l.lane}.${f}`).toBeGreaterThan(0);
      expect(firstDifference(l[f], b.lanes[i][f], `${l.lane}.${f}`)).toBeNull();
    }
  });
}
const at = (l: LaneTimeline) => l.samples.filter((x) => x.t >= 60000);

// several full simulations per case: generous timeout for a loaded parallel suite
describe('pool limit in the throughput loops (spec §6)', { timeout: 20000 }, () => {
  it('no wait: virtual equals platform in every lane (rule 2)', () => {
    for (const cores of [1, 4, 256]) {
      const a = sim({ cores, load: 100000 }), b = sim({ cores, load: 100000, threads: 'virtual' });
      expectSameLanes(a, b, ['samples', 'events']);
    }
  });

  it.each(['g1', 'zgc', 'parallel', 'serial'] as const)('io=50 caps platform between 3900 and 4000 with %s (rule 3)', (gc) => {
    for (const l of sim({ ioMs: 50, load: 10000, gc }).lanes) {
      const live = at(l).map((x) => x.liveRps);
      expect(live.length).toBeGreaterThan(0);
      expect(Math.min(...live), l.lane).toBeGreaterThan(3900);
      expect(Math.max(...live), l.lane).toBeLessThan(4000);
    }
  });

  it('virtual: the wait does not change capacity (rule 4)', () => {
    const a = sim({ threads: 'virtual', load: 10000 }), b = sim({ threads: 'virtual', load: 10000, ioMs: 50 });
    expectSameLanes(a, b, ['throughput']);
  });

  it('when the CPU is the lower limit both kinds tie (rule 6)', () => {
    const a = sim({ ioMs: 1, load: 100000 }), b = sim({ ioMs: 1, load: 100000, threads: 'virtual' });
    expectSameLanes(a, b, ['throughput']);
  });

  it('the warm label follows the CPU, not the pool (decision 8)', () => {
    const warmAt = (over: Partial<Params>) => laneOf(sim(over), 'traditional').segments.find((x) => x.label === 'warm')!.start;
    expect(warmAt({ ioMs: 50, load: 3000 })).toBe(warmAt({ load: 3000 }));
  });

  it('samples keep the limits: zeros before ready, pauses cut rps but not liveRps', () => {
    for (const l of sim({ ioMs: 50, load: 10000, gc: 'serial' }).lanes) {
      const before = l.samples.filter((x) => x.t < l.readyMs), after = l.samples.filter((x) => x.t >= l.readyMs);
      expect(before.length, l.lane).toBeGreaterThan(0);
      // t of the first offending sample
      expect(before.find((x) => x.rps !== 0 || x.cpuRps !== 0 || x.liveRps !== 0 || x.cpuUs !== 0)?.t, l.lane).toBeUndefined();
      expect(after.find((x) => !(x.cpuUs > 0 && x.rps <= x.cpuRps && x.rps <= x.liveRps))?.t, l.lane).toBeUndefined();
      const paused = at(l).filter((x) => x.gc.pausedMs > 0);
      expect(paused.length, l.lane).toBeGreaterThan(0);
      for (const x of paused) expect(x.rps).toBeLessThan(x.liveRps);
    }
  });

  it('a fully paused step without a pool limit serves 0, not NaN', () => {
    const l = laneOf(sim({ load: 100000, ramGb: 1, gc: 'serial' }), 'traditional');
    const stopped = l.samples.filter((x) => x.gc.pausedMs >= 50);
    expect(stopped.length).toBeGreaterThan(0);
    for (const x of stopped) {
      expect(x).toMatchObject({ rps: 0, cpuRps: 0 });
      expect(x.liveRps).toBeGreaterThan(0);
    }
  });
});

describe('pool capacity', () => {
  it('a longer wait never raises the pool limit (rule 5)', () => {
    const caps = [1, 5, 50, 200, 1000].map((ioMs) => poolCapacityRps({ ...DEFAULT_PARAMS, ioMs }, 67));
    expect([...caps].sort((a, b) => b - a)).toEqual(caps);
  });

  it('no limit without a wait or with virtual threads', () => {
    expect(poolCapacityRps(DEFAULT_PARAMS, 67)).toBe(Infinity);
    expect(poolCapacityRps({ ...DEFAULT_PARAMS, ioMs: 50, threads: 'virtual' }, 67)).toBe(Infinity);
  });

  it('the ceiling counts the wait only', () => {
    expect(poolCeilingRps(0)).toBeNull();
    expect(poolCeilingRps(1)).toBe(200000);
    expect(poolCeilingRps(50)).toBe(4000);
  });
});

describe('requests in flight', () => {
  it("in-flight counts follow Little's law (rule 7)", () => {
    const p: Params = { ...DEFAULT_PARAMS, ioMs: 50, load: 10000 };
    const cap = poolCapacityRps(p, 67);
    expect(inFlight(p, { liveRps: cap, cpuUs: 67 })).toMatchObject({ total: 200, onCpu: 1, waiting: 199, limit: 'pool' });
    expect(inFlight({ ...p, threads: 'virtual' }, { liveRps: 59000, cpuUs: 67 }))
      .toEqual({ total: 501, onCpu: 1, waiting: 500, excessRps: 0, limit: 'load' });
    expect(inFlight({ ...p, threads: 'virtual', load: 100000 }, { liveRps: 59000, cpuUs: 67 }))
      .toMatchObject({ onCpu: 4, limit: 'cpu', excessRps: 41000 });
  });

  it('platform threads below the pool limit are bound by the CPU', () => {
    expect(inFlight({ ...DEFAULT_PARAMS, ioMs: 1, load: 100000 }, { liveRps: 59000, cpuUs: 67 }).limit).toBe('cpu');
  });

  it('a near-idle app has whole, non-negative counts', () => {
    expect(inFlight({ ...DEFAULT_PARAMS, load: 1, ioMs: 1000 }, { liveRps: 199, cpuUs: 67 })).toMatchObject({ total: 1, onCpu: 1, waiting: 0 });
  });

  it('nothing is in flight before the app is ready', () => {
    expect(inFlight({ ...DEFAULT_PARAMS, ioMs: 50 }, { liveRps: 0, cpuUs: 0 })).toMatchObject({ total: 0, onCpu: 0, waiting: 0 });
  });
});
