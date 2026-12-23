import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS } from '../../src/embed/params';
import { stateAt } from '../../src/engine/state';
import { SAMPLE_MAX, SAMPLE_TICK_MS, inFlight, poolCapacityRps, poolCeilingRps, sampleThreads } from '../../src/engine/threads';
import { toStory } from '../../src/engine/timescale';
import { SCENARIOS } from '../../src/scenarios';
import type { LaneId, LaneTimeline, Params, SimState, Timeline } from '../../src/engine/types';
import { shortThread, splitWaiting } from '../../src/ui/map/threads';
import { firstShownPause, sim } from './helpers/pauses';

const s = SCENARIOS.orders;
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
    const tl = sim({ ioMs: 50, load: 10000, gc });
    for (const l of tl.lanes) {
      const live = at(l).map((x) => x.liveRps);
      expect(live, l.lane).toEqual(at(l).map((x) => poolCapacityRps(tl.params, x.cpuUs)));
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

  it('float noise does not add a busy core', () => {
    const p: Params = { ...DEFAULT_PARAMS, cores: 4, threads: 'virtual', ioMs: 50, load: 100000 };
    expect(inFlight(p, { liveRps: 1e6 / 20.5, cpuUs: 20.5 }).onCpu).toBe(1);
    expect(inFlight(p, { liveRps: 1.001e6 / 20.5, cpuUs: 20.5 }).onCpu).toBe(2);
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

type LaneState = SimState['lanes'][LaneId];
const appOf = (st: LaneState) => st.threads.filter((t) => t.kind === 'app');
const stateOf = (tl: Timeline, storyMs: number) => stateAt(tl, s, storyMs).lanes.traditional;
const at30s = (over: Partial<Params>) => stateOf(sim(over), 30000);

describe('app threads in the state', { timeout: 20000 }, () => {
  it('virtual without a wait: one carrier per active CPU, each with a mounted thread', () => {
    const st = at30s({ threads: 'virtual', load: 100000 });
    const app = appOf(st);
    expect(app.map((t) => t.name)).toEqual([1, 2, 3, 4].map((i) => `ForkJoinPool-1-worker-${i}`));
    expect(app.some((t) => t.core !== null)).toBe(true);
    expect(app.every((t) => t.mounted && !t.idle)).toBe(true);
    expect(new Set(app.map((t) => t.mounted)).size).toBe(4);
    expect(st.flight).toBeNull();
  });

  it('virtual with a wait: the carriers with nothing to run are idle, not waiting', () => {
    const st = at30s({ threads: 'virtual', ioMs: 50, load: 10000 });
    const app = appOf(st);
    expect(app).toHaveLength(4);
    expect(st.flight!.onCpu).toBe(1);
    expect(app[0].mounted).toBe(st.flight!.sample.find((x) => x.place === 'cpu')!.name);
    for (const t of app.slice(1)) expect(t).toEqual({ name: t.name, kind: 'app', core: null, idle: true });
    expect(splitWaiting(st.threads, 0).waiting).toEqual([]);
  });

  it('io=50 with platform threads: one busy core, the pool full, the CPU spare', () => {
    const st = at30s({ ioMs: 50, load: 10000 });
    expect(st.flight).toMatchObject({ total: 200, onCpu: 1, waiting: 199, limit: 'pool', threads: 'platform' });
    expect(appOf(st)).toHaveLength(1);
    expect(appOf(st)[0].core).not.toBeNull();
    expect(appOf(st)[0].name).toBe(st.flight!.sample.find((x) => x.place === 'cpu')!.name);
  });

  it('the busy worker cap of 8 is lifted when requests wait', () => {
    expect(at30s({ cores: 32, ioMs: 5, threads: 'virtual', load: 100000 }).flight!.onCpu).toBe(7);   // 100000 × 67 µs = 6.7 CPUs
    const big = at30s({ cores: 64, ioMs: 200, threads: 'virtual', load: 100000, tieredCompilation: true, tieredStopAtLevel: 1 });
    expect(appOf(big).filter((t) => t.core !== null).length).toBeGreaterThan(8);
  });

  it('cores=256: unique names, no core past the CPUs', () => {
    const tl = sim({ cores: 256, ioMs: 50, load: 100000, threads: 'virtual' });
    const cold = toStory('run', laneOf(tl, 'traditional').readyMs, tl) + 1;   // interpreted code: the most busy cores
    expect(stateOf(tl, cold).flight!.onCpu).toBeGreaterThan(SAMPLE_MAX);
    for (const st of [stateOf(tl, cold), stateOf(tl, 15000)]) {
      const names = st.threads.flatMap((t) => [t.name, ...(t.mounted ? [t.mounted] : [])]);
      expect(new Set(names).size).toBe(names.length);
      expect(st.threads.every((t) => t.core === null || t.core < 256)).toBe(true);
    }
  });

  it('one CPU: a carrier that lost its core to the JIT is waiting, not idle', () => {
    const tl = sim({ cores: 1, threads: 'virtual', ioMs: 5 });
    const lane = laneOf(tl, 'traditional');
    const x = lane.samples.find((y) => y.t > lane.readyMs && y.compilingThreads > 0)!;
    const st = stateOf(tl, toStory('run', x.t, tl) + 0.5);
    const carrier = appOf(st)[0];
    expect(carrier.core).toBeNull();
    expect(carrier.idle).toBeUndefined();
    expect(splitWaiting(st.threads, x.compilingThreads).waiting).toContain(carrier);
  });

  it.each([
    ['virtual', { threads: 'virtual', ioMs: 50, load: 100000 }, 4],
    ['virtual', { threads: 'virtual', ioMs: 5, load: 100000, cores: 2 }, 2],
    ['platform', { ioMs: 1, load: 100000 }, 4],
  ] as const)('CPU as the limit (%s, %o): work for every CPU, the coreless threads wait for one', (_, over, cpus) => {
    const tl = sim(over);
    const lane = laneOf(tl, 'traditional');
    let coreless = 0;
    let fewer = 0;   // instants at which the CPUs left over are fewer than the active ones
    for (const x of lane.samples.filter((y) => y.t >= lane.readyMs && y.compilingThreads > 0)) {
      const st = stateOf(tl, toStory('run', x.t, tl) + 0.001);
      if (st.gc.pause || st.flight!.limit !== 'cpu') continue;
      const app = appOf(st);
      expect(app).toHaveLength(cpus);
      expect(app.some((t) => t.idle)).toBe(false);
      expect(new Set(app.map((t) => t.mounted ?? t.name)).size).toBe(cpus);
      const without = app.filter((t) => t.core === null);
      expect(splitWaiting(st.threads, x.compilingThreads).waiting).toEqual(expect.arrayContaining(without));
      coreless += without.length;
      if (st.flight!.onCpu < cpus) fewer++;
    }
    expect(coreless).toBeGreaterThan(0);
    expect(fewer).toBeGreaterThan(0);
  });

  it('flight is null until ready, then counts from the first ready instant', () => {
    const tl = sim({ ioMs: 50, load: 10000 });
    const ready = laneOf(tl, 'traditional').readyMs;
    const before = stateOf(tl, toStory('run', ready - 1, tl));
    expect(before.flight).toBeNull();
    expect(appOf(before)).toHaveLength(8);
    const after = stateOf(tl, toStory('run', ready, tl) + 0.001);
    expect(after.ready).toBe(true);
    expect(after.flight!.total).toBeGreaterThan(0);
  });

  it('the waiting total survives a long pause', () => {
    const { tl } = firstShownPause('traditional', { gc: 'serial', ramGb: 1, ioMs: 50, load: 100000 });
    const lane = laneOf(tl, 'traditional');
    const full = lane.samples.find((x) => x.t > lane.readyMs && x.gc.pausedMs === 50)!;
    expect(stateOf(tl, toStory('run', full.t, tl)).flight!.waiting).toBeGreaterThan(150);
  });

  it.each([['virtual', 0], ['virtual', 50], ['platform', 1]] as const)('nothing changes hands during a displayed pause (%s, io=%i)', (threads, ioMs) => {
    const { tl, from } = firstShownPause('traditional', { gc: 'serial', ramGb: 1, threads, ioMs, load: 100000 });
    const start = stateOf(tl, from);
    const mounted = (st: LaneState) => appOf(st).map((t) => (threads === 'virtual' ? t.mounted : t.name));
    expect(mounted(start)).toHaveLength(4);
    expect(mounted(start).every(Boolean)).toBe(true);
    const stages = new Set<string>();
    const stopped = new Set<number>();
    for (let ms = from; ms < from + 295; ms += 5) {
      const st = stateOf(tl, ms);
      stages.add(st.gc.pause!.stage);
      expect(mounted(st), `at ${ms}`).toEqual(mounted(start));
      expect(st.flight).toEqual(start.flight);
      stopped.add(appOf(st).filter((t) => t.paused).length);
      if (st.gc.pause!.stage === 'stopped') expect(appOf(st).every((t) => t.core === null && t.paused), `at ${ms}`).toBe(true);
    }
    expect([...stopped]).toEqual([0, 1, 2, 3, 4]);   // one by one
    expect([...stages]).toEqual(['arriving', 'stopped']);
  });

  it('only busy carriers stop at the safepoint: idle ones are already safe', () => {
    const { tl, from } = firstShownPause('traditional', { gc: 'serial', cores: 8, ramGb: 1, threads: 'virtual', ioMs: 50, load: 10000 });
    const busy = stateOf(tl, from).flight!.onCpu;
    expect(busy).toBeGreaterThan(1);
    expect(busy).toBeLessThan(8);
    const seen = new Set<number>();
    for (let ms = from; ms <= from + 110; ms += 2) {
      const app = appOf(stateOf(tl, ms));
      expect(app.some((t) => t.idle && t.paused)).toBe(false);
      expect(app.filter((t) => t.idle)).toHaveLength(8 - busy);
      seen.add(app.filter((t) => t.paused).length);
    }
    // one by one, evenly over the arriving stage: every count from none to all the busy ones
    expect([...seen]).toEqual(Array.from({ length: busy + 1 }, (_, i) => i));
  });

  it("defaults: no flight and today's eight workers", () => {
    const st = at30s({});
    expect(st.flight).toBeNull();
    expect(appOf(st).map((t) => t.name)).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((i) => `worker-${i}`));
    expect(appOf(st).some((t) => 'mounted' in t || 'idle' in t)).toBe(false);
  });
});

describe('illustrative thread sample', () => {
  const p: Params = { ...DEFAULT_PARAMS, threads: 'virtual', ioMs: 50, load: 10000 };
  const places = (f: ReturnType<typeof sampleThreads>) => f.sample.map((x) => x.place);

  it('moves with the story and is deterministic (rule 10)', () => {
    const f = inFlight(p, { liveRps: 59000, cpuUs: 67 });
    const a = sampleThreads(f, 'virtual', 20000);
    expect(sampleThreads(f, 'virtual', 20000)).toEqual(a);
    expect(sampleThreads(f, 'virtual', 20000 + SAMPLE_TICK_MS - 1)).toEqual(a);
    expect(sampleThreads(f, 'virtual', 20000 + SAMPLE_TICK_MS).onCpu).not.toEqual(a.onCpu);
    expect(a.sample).toHaveLength(12);
    expect(a.sample.some((x) => x.place === 'ready')).toBe(false);   // the CPU is not the limit
  });

  it('threads are ready to run only when the CPU is the limit', () => {
    const f = inFlight({ ...p, load: 100000 }, { liveRps: 59000, cpuUs: 67 });
    expect(places(sampleThreads(f, 'virtual', 0))).toEqual([...Array(4).fill('cpu'), ...Array(3).fill('ready'), ...Array(5).fill('waiting')]);
  });

  it('cores beyond the sampled ones get names after the sample', () => {
    const f = inFlight({ ...p, cores: 8, load: 100000 }, { liveRps: 1e6, cpuUs: 60 });
    expect(f.onCpu).toBe(6);
    expect(sampleThreads(f, 'virtual', 0).onCpu).toEqual(['vt-1', 'vt-2', 'vt-3', 'vt-4', 'vt-13', 'vt-14']);
  });

  it('a sample that holds every request shows all the ones on the CPU', () => {
    const six = { total: 6, onCpu: 6, waiting: 0, excessRps: 0, limit: 'load' } as const;
    const all = sampleThreads(six, 'virtual', 0);
    expect(places(all)).toEqual(Array(6).fill('cpu'));
    expect(all.onCpu).toEqual(['vt-1', 'vt-2', 'vt-3', 'vt-4', 'vt-5', 'vt-6']);
    expect(places(sampleThreads({ ...six, total: 12, waiting: 6 }, 'virtual', 0)).filter((x) => x === 'waiting')).toHaveLength(6);
    expect(places(sampleThreads({ ...six, total: 13, waiting: 7 }, 'virtual', 0)).filter((x) => x === 'cpu')).toHaveLength(4);
  });

  it('names on the cores are unique, whatever the counts', () => {
    for (const limit of ['load', 'pool', 'cpu'] as const) for (const total of [1, 3, 6, 11, 12, 13, 200]) {
      for (const onCpu of [1, 4, 6, 12, 40].filter((x) => x <= total)) for (const busy of [onCpu, 64]) {
        const got = sampleThreads({ total, onCpu, waiting: total - onCpu, excessRps: 0, limit }, 'virtual', 4400, busy);
        expect(got.onCpu).toHaveLength(busy);
        expect(new Set(got.onCpu).size).toBe(busy);
        // no thread is on a core and elsewhere in the sample at once
        for (const x of got.sample) expect(got.onCpu.includes(x.name), `${x.name} ${total}/${onCpu}`).toBe(x.place === 'cpu');
      }
    }
  });

  it('platform threads are workers; few or no requests give a short or empty sample', () => {
    const one = { total: 1, onCpu: 1, waiting: 0, excessRps: 0, limit: 'load' } as const;
    expect(sampleThreads(one, 'platform', 1234)).toEqual({ sample: [{ name: 'worker-1', place: 'cpu' }], onCpu: ['worker-1'] });
    expect(sampleThreads({ ...one, total: 0, onCpu: 0 }, 'platform', 1234)).toEqual({ sample: [], onCpu: [] });
  });

  it('a carrier has a short name', () => {
    expect(shortThread('ForkJoinPool-1-worker-3')).toBe('c-3');
  });
});
