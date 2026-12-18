import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS } from '../../src/embed/params';
import * as C from '../../src/engine/constants';
import { createGc, startAllocMb } from '../../src/engine/gc';
import { ALL_LANES } from '../../src/engine/lanes';
import { simulate } from '../../src/engine/simulate';
import { SCENARIOS } from '../../src/scenarios';
import type { Collector, GcChoice, LaneId, LaneTimeline, Params, Timeline } from '../../src/engine/types';
import { activeProcessorCount } from '../../src/flags/rules';

const s = SCENARIOS.orders;
const P = (over: Partial<Params> = {}): Params => ({ ...DEFAULT_PARAMS, ...over });
const COLLECTORS: Collector[] = ['serial', 'parallel', 'g1', 'zgc'];
const STEP = C.SIM_STEP_MS;

const cache = new Map<string, Timeline>();
function sim(over: Partial<Params>): Timeline {
  const key = JSON.stringify(over);
  if (!cache.has(key)) cache.set(key, simulate(s, P(over)));
  return cache.get(key)!;
}
const lane = (tl: Timeline, id: LaneId = 'traditional'): LaneTimeline => tl.lanes.find((l) => l.lane === id)!;
const gcEvents = (l: LaneTimeline) => l.events.filter((e) => e.kind.startsWith('gc.'));
const lastMinute = (l: LaneTimeline) => l.samples.filter((x) => x.t >= C.RUN_END_MS - 60000);
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

const HIGH = { load: 100000, cores: 4, ramGb: 2 as const };

// each case runs several full simulations: generous timeout for a loaded parallel suite
describe('GC inside the throughput loops (spec §6)', { timeout: 20000 }, () => {
  it('max pause order: Serial > Parallel ≥ G1 > ZGC, ZGC < 1 ms (rule 4)', () => {
    const maxPause = (gc: Collector) => {
      const l = lane(sim({ ...HIGH, gc }));
      const ps = gcEvents(l).filter((e) => e.data.pause === true && e.t >= C.RUN_END_MS - 60000).map((e) => Number(e.data.durationMs));
      expect(ps.length, gc).toBeGreaterThan(0);
      return Math.max(...ps);
    };
    const [serial, parallel, g1, zgc] = COLLECTORS.map(maxPause);
    expect(serial).toBeGreaterThan(parallel);
    expect(parallel).toBeGreaterThanOrEqual(g1);
    expect(g1).toBeGreaterThan(zgc);
    expect(zgc).toBeLessThan(1);
  });

  it('throughput order: Parallel > G1 > ZGC, Parallel > Serial; 1 core: Serial ≈ Parallel (rule 5)', () => {
    const rps = (gc: Collector, over: Partial<Params> = {}) => mean(lastMinute(lane(sim({ ...HIGH, gc, ...over }))).map((x) => x.rps));
    const [serial, parallel, g1, zgc] = COLLECTORS.map((gc) => rps(gc));
    expect(parallel).toBeGreaterThan(g1);
    expect(g1).toBeGreaterThan(zgc);
    expect(parallel).toBeGreaterThan(serial);
    const s1 = rps('serial', { cores: 1 }), p1 = rps('parallel', { cores: 1 });
    expect(Math.abs(s1 - p1) / Math.max(s1, p1)).toBeLessThanOrEqual(0.05);
  });

  it('low load hides GC: mean share of capacity lost < 1% for every collector (rule 8)', () => {
    for (const gc of COLLECTORS) {
      const p = P({ load: 100, gc });
      const cpus = activeProcessorCount(p);
      for (const l of sim({ load: 100, gc }).lanes) {
        const xs = l.samples.filter((x) => x.t >= l.readyMs);
        const lost = xs.reduce((a, x) => a + x.gc.pausedMs / STEP + x.gc.barrier + (x.gc.concurrentThreads * C.GC_CONC_CPU_SHARE) / cpus, 0) / xs.length;
        expect(lost, `${gc} ${l.lane}`).toBeLessThan(0.01);
      }
    }
  });

  it('ram=1 shows each mechanism within 120 s (rule 7 calibration)', () => {
    const ev = (gc: Collector) => gcEvents(lane(sim({ load: 100000, ramGb: 1, gc })));
    for (const gc of ['serial', 'parallel'] as const) expect(ev(gc).filter((e) => e.kind === 'gc.full').length, gc).toBeGreaterThanOrEqual(1);
    const g1 = ev('g1');
    expect(g1.some((e) => e.kind === 'gc.concurrent' && e.data.cycle === 'mark')).toBe(true);
    expect(g1.some((e) => e.kind === 'gc.mixed')).toBe(true);
    expect(ev('zgc').some((e) => e.kind === 'gc.concurrent' && e.data.cycle === 'old')).toBe(true);
  });

  it('a long pause zeroes the steps it covers (rule 10)', () => {
    const l = lane(sim({ load: 100000, ramGb: 1, gc: 'serial' }));
    const full = gcEvents(l).find((e) => e.kind === 'gc.full' && Number(e.data.durationMs) > 100);
    expect(full).toBeDefined();
    const end = full!.t + Number(full!.data.durationMs);
    const inside = l.samples.filter((x) => x.t >= full!.t && x.t + STEP <= end);
    expect(inside.length).toBeGreaterThan(0);
    for (const x of inside) expect(x.rps).toBe(0);
    // the edges are partial: the step that holds the start loses only its paused share
    const edge = l.samples.find((x) => x.t < full!.t && x.t + STEP > full!.t)!;
    if (edge.gc.pausedMs < STEP) expect(edge.rps).toBeGreaterThan(0);
  });

  it('no GC before ready; readyMs does not depend on the collector (§7.2.2)', () => {
    const ready = new Map<LaneId, number>();
    for (const gc of COLLECTORS) {
      for (const l of sim({ load: 100000, ramGb: 1, gc }).lanes) {
        expect(gcEvents(l).every((e) => e.t >= l.readyMs), `${gc} ${l.lane}`).toBe(true);
        if (!ready.has(l.lane)) ready.set(l.lane, l.readyMs);
        expect(l.readyMs, `${gc} ${l.lane}`).toBe(ready.get(l.lane));
      }
    }
  });

  it('samples carry the heap and the GC step; before ready, the seeded heap and zeros', () => {
    const p = P({ gc: 'g1' });
    for (const l of sim({ gc: 'g1' }).lanes) {
      expect(l.collector).toBe(l.lane === 'native' ? 'serial' : 'g1');
      const seed = createGc(l.lane, l.collector, p, startAllocMb(l.lane, p)).heap();
      for (const x of l.samples.filter((y) => y.t < l.readyMs)) {
        expect(x.gc).toEqual({ pausedMs: 0, concurrentThreads: 0, barrier: 0 });
        expect(x.heap).toEqual(seed);
      }
      const after = l.samples.filter((y) => y.t >= l.readyMs);
      expect(after.every((x) => Number.isFinite(x.heap.edenMb) && Number.isFinite(x.gc.pausedMs))).toBe(true);
      expect(after[after.length - 1].heap.allocatedMb).toBeGreaterThan(seed.allocatedMb);
    }
  });

  it('GC events are merged into the lane events, sorted by (phase, t)', () => {
    const l = lane(sim({ ...HIGH, gc: 'g1' }));
    expect(gcEvents(l).length).toBeGreaterThan(0);
    const run = l.events.filter((e) => e.phase === 'run');
    run.forEach((e, i) => { if (i > 0) expect(e.t).toBeGreaterThanOrEqual(run[i - 1].t); });
    const firstRun = l.events.findIndex((e) => e.phase === 'run');
    expect(l.events.slice(firstRun).every((e) => e.phase === 'run')).toBe(true);
  });

  it('native ignores gc', () => {
    const choices: GcChoice[] = ['default', ...COLLECTORS];
    for (const gc of choices) expect(lane(sim({ load: 100000, gc }), 'native').collector, gc).toBe('serial');
    expect(lane(sim({ load: 100000, gc: 'zgc' }), 'native').events).toEqual(lane(sim({ load: 100000, gc: 'g1' }), 'native').events);
    expect(gcEvents(lane(sim({ load: 100000, gc: 'zgc' }), 'native')).length).toBeGreaterThan(0);
  });

  it('collector of each lane is the resolved one', () => {
    for (const l of sim({ cores: 1 }).lanes) expect(l.collector).toBe('serial');
    expect(lane(sim({ ramGb: 4 })).collector).toBe('g1');
    expect(ALL_LANES.length).toBe(sim({}).lanes.length);
  });

  it('no collector has both the highest throughput and the lowest pause, 2–32 cores × load 20000/100000 (spec §2)', { timeout: 120000 }, () => {
    const rows: string[] = [];
    const cells: { name: string; best: Collector; calm: Collector }[] = [];
    for (const cores of [2, 4, 8, 16, 32]) {
      for (const load of [20000, 100000]) {
        const cell = COLLECTORS.map((gc) => {
          const l = lane(sim({ cores, load, ramGb: 2, gc }));
          const rps = mean(lastMinute(l).map((x) => x.rps));
          const ps = gcEvents(l).filter((e) => e.data.pause === true && e.t >= C.RUN_END_MS - 60000).map((e) => Number(e.data.durationMs));
          return { gc, rps, maxPause: ps.length ? Math.max(...ps) : 0 };
        });
        rows.push(`${cores}c ${load}: ` + cell.map((c) => `${c.gc} ${Math.round(c.rps)} / ${c.maxPause.toFixed(1)} ms`).join(' | '));
        const best = cell.reduce((a, b) => (b.rps > a.rps ? b : a));
        const calm = cell.reduce((a, b) => (b.maxPause < a.maxPause ? b : a));
        cells.push({ name: `${cores} cores, load ${load}`, best: best.gc, calm: calm.gc });
        const [serial, parallel, g1, zgc] = cell.map((c) => c.rps);
        expect(parallel, `Parallel > Serial, ${cores} cores, load ${load}`).toBeGreaterThan(serial);
        // rule 5 where the machine is saturated
        if (load === 100000 && cores <= 8) {
          expect(parallel, `Parallel > G1, ${cores} cores`).toBeGreaterThan(g1);
          expect(g1, `G1 > ZGC, ${cores} cores`).toBeGreaterThan(zgc);
        }
      }
    }
    if (process.env.GC_SWEEP) console.log(rows.join('\n'));
    for (const c of cells) expect(c.best, c.name).not.toBe(c.calm);
  });
});
