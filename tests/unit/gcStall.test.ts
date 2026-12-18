import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS } from '../../src/embed/params';
import * as C from '../../src/engine/constants';
import { gcSummary, stopsApp } from '../../src/engine/gcSummary';
import { simulate } from '../../src/engine/simulate';
import { stateAt } from '../../src/engine/state';
import { toStory } from '../../src/engine/timescale';
import { createGcLoop } from '../../src/engine/throughput';
import type { GcStep, LaneTimeline, Params, Timeline, TimelineEvent } from '../../src/engine/types';
import { activeProcessorCount, gcThreadCounts } from '../../src/flags/rules';
import { SCENARIOS } from '../../src/scenarios';
import { pauseColumns } from '../../src/ui/compare/ThroughputChart.svelte';
import { gcCountersAt } from '../../src/ui/map/memory/counters';

/**
 * ZGC concurrent backlog (residual finding after the final review): it must stay bounded, and no concurrent work may be
 * left uncharged past the run end. Old cycles get a queue of their own (generational ZGC, JEP 439), and when cycles still
 * arrive faster than ConcGCThreads drain them the allocating threads stall (JDK log "Allocation Stall"): the stall is
 * charged to the steps it covers as stopped time, but it is not a GC pause.
 */
const s = SCENARIOS.orders;
const STEP = C.SIM_STEP_MS;
const BOUND = 1000;   // ZGC_STALL_BACKLOG_MS
const cache = new Map<string, Timeline>();
function sim(over: Partial<Params>): Timeline {
  const key = JSON.stringify(over);
  if (!cache.has(key)) cache.set(key, simulate(s, { ...DEFAULT_PARAMS, ...over }));
  return cache.get(key)!;
}
const trad = (tl: Timeline): LaneTimeline => tl.lanes.find((l) => l.lane === 'traditional')!;
const cycles = (l: LaneTimeline) => l.events.filter((e) => e.kind === 'gc.concurrent');
const stalls = (l: LaneTimeline) => l.events.filter((e) => e.kind === 'gc.stall');
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const lastMinuteRps = (l: LaneTimeline) => mean(l.samples.filter((x) => x.t >= C.RUN_END_MS - 60000).map((x) => x.rps));

describe('ZGC allocation stall', { timeout: 120000 }, () => {
  it('the bound constant is the one the tests use', () => {
    expect(C.ZGC_STALL_BACKLOG_MS).toBe(BOUND);
  });

  it('bounds the concurrent backlog: ram 1–16 × cores 2–32 at load 100000', () => {
    const bad: string[] = [];
    for (const ramGb of [1, 2, 4, 8, 16] as const) {
      for (const cores of [2, 4, 8, 12, 16, 32]) {
        const l = trad(sim({ gc: 'zgc', load: 100000, ramGb, cores }));
        for (const e of cycles(l)) {
          const ms = Number(e.data.concurrentMs);
          const from = Number(e.data.concurrentFrom);
          const allowed = Math.max(ms, BOUND);
          if (from - e.t > allowed + STEP) bad.push(`ram ${ramGb} cores ${cores} t=${e.t}: lag ${(from - e.t).toFixed(0)} > ${allowed.toFixed(0)}`);
          if (from + ms > C.RUN_END_MS + allowed + STEP) bad.push(`ram ${ramGb} cores ${cores} t=${e.t}: ends ${(from + ms - C.RUN_END_MS).toFixed(0)} ms past the run`);
        }
      }
    }
    expect(bad.slice(0, 10).join('\n')).toBe('');
  });

  it('charges the concurrent work within the run: the uncharged tail is at most one bounded backlog', () => {
    for (const cores of [8, 16]) {
      for (const ramGb of [1, 2] as const) {
        const l = trad(sim({ gc: 'zgc', load: 100000, ramGb, cores }));
        const cs = cycles(l);
        const reported = cs.reduce((a, e) => a + Number(e.data.concurrentMs) * Number(e.data.threads), 0);
        // samples run to RUN_END_MS: nothing past the run end is integrated
        const busy = l.samples.filter((x) => x.t >= l.readyMs).reduce((a, x) => a + x.gc.concurrentThreads * STEP, 0);
        const threads = Math.max(...cs.map((e) => Number(e.data.threads)));
        const oneBacklog = threads * Math.max(BOUND, ...cs.map((e) => Number(e.data.concurrentMs))) + threads * STEP;
        expect(busy, `cores ${cores} ram ${ramGb}`).toBeLessThanOrEqual(reported + 1e-6);
        expect(reported - busy, `cores ${cores} ram ${ramGb}`).toBeLessThanOrEqual(oneBacklog);
      }
    }
  });

  it('8 cores, ram 1, load 100000: the work left queued past the run before is charged now, so capacity drops', () => {
    const l = trad(sim({ gc: 'zgc', load: 100000, ramGb: 1, cores: 8 }));
    // before the fix (debe890) the last minute served 82243 rps here, with 10.5 s of queued work never charged
    expect(lastMinuteRps(l)).toBeLessThan(82243 * 0.99);
    // the backlog came from old cycles blocking the young ones in one queue: with a queue per generation ZGC keeps up
    expect(stalls(l)).toHaveLength(0);
  });

  it('an app allocating faster than ZGC drains stalls: bounded backlog, stall time charged as stopped time', () => {
    const p: Params = { ...DEFAULT_PARAMS, gc: 'zgc', load: 1e7, ramGb: 1, cores: 4 };
    const loop = createGcLoop('traditional', p);
    const cpus = activeProcessorCount(p);
    const capacityAt = (c: number) => c * 100000;   // a very cheap request: ~4x the allocation rate of the scenario
    const samples: { t: number; rps: number; gc: GcStep }[] = [];
    for (let t = 0; t <= C.RUN_END_MS; t += STEP) {
      const { rps, gc } = loop.step(t, cpus, capacityAt);
      samples.push({ t, rps, gc });
    }
    const st = loop.events.filter((e) => e.kind === 'gc.stall');
    expect(st.length).toBeGreaterThan(0);
    for (const e of st) {
      expect(e.data.pause, 'a stall is not a GC pause').toBe(false);
      expect(Number(e.data.durationMs)).toBeGreaterThan(0);
    }
    for (const e of loop.events.filter((x) => x.kind === 'gc.concurrent')) {
      const allowed = Math.max(Number(e.data.concurrentMs), BOUND);
      expect(Number(e.data.concurrentFrom) - e.t, `t=${e.t}`).toBeLessThanOrEqual(allowed + STEP);
    }
    let stalled = 0;
    for (const x of samples) {
      expect(x.gc.stalledMs).toBeLessThanOrEqual(x.gc.pausedMs + 1e-9);
      if (x.gc.pausedMs >= STEP - 1e-9) expect(x.rps, `t=${x.t}`).toBe(0);
      stalled += x.gc.stalledMs;
    }
    const total = st.filter((e) => e.t + Number(e.data.durationMs) <= C.RUN_END_MS).reduce((a, e) => a + Number(e.data.durationMs), 0);
    expect(stalled).toBeGreaterThanOrEqual(total - 1e-6);
    expect(stalled / (samples.length * STEP)).toBeGreaterThan(0.01);
    // rule 4 still holds: every GC pause of the lane stays under 1 ms
    const lane = { lane: 'traditional', collector: 'zgc', readyMs: 0, events: loop.events, samples } as unknown as LaneTimeline;
    const g = gcSummary(lane);
    expect(g.maxPauseMs!).toBeLessThan(1);
    expect(g.byKind.stall).toBe(st.length);
    expect(g.stalledPct).toBeCloseTo((100 * stalled) / (samples.length * STEP), 9);
    expect(g.pausedPct + g.stalledPct).toBeCloseTo((100 * samples.reduce((a, x) => a + x.gc.pausedMs, 0)) / (samples.length * STEP), 9);
  });

  it('no stall where ZGC keeps up (4 cores, ram 2, load 1000)', () => {
    expect(stalls(trad(sim({ gc: 'zgc', load: 1000, ramGb: 2, cores: 4 })))).toHaveLength(0);
  });

  it('a stall shows as a stop on screen, in the compare marks and in the counters, never as the longest pause', () => {
    const base = sim({ gc: 'zgc', load: 100000, ramGb: 1, cores: 8 });
    const l0 = trad(base);
    const conc = gcThreadCounts('zgc', activeProcessorCount(base.params)).concurrent;
    // a stall before the first stop of the lane: the first stop is always shown (display thinning keeps it)
    const first = l0.events.find((e) => e.phase === 'run' && stopsApp(e))!;
    const t = Math.max(l0.readyMs, first.t - 400);
    const stallEv: TimelineEvent = { lane: 'traditional', phase: 'run', t, kind: 'gc.stall', block: 'memory', data: { collector: 'zgc', pause: false, durationMs: 300, freedMb: 0, promotedMb: 0, threads: conc } };
    const events = [...l0.events, stallEv].sort((a, b) => (a.phase === b.phase ? a.t - b.t : a.phase === 'build' ? -1 : 1));
    const tl: Timeline = { ...base, lanes: base.lanes.map((l) => (l.lane === 'traditional' ? { ...l, events } : l)) };
    const lane = trad(tl);
    const st = stateAt(tl, s, toStory('run', t, tl) + 1).lanes.traditional;
    expect(st.gc.pause?.kind).toBe('gc.stall');
    expect(st.threads.some((th) => th.paused)).toBe(true);
    const xOf = (ms: number) => ms / 100;
    expect(pauseColumns(events, xOf).some((c) => c.col === Math.floor(xOf(t)))).toBe(true);
    const counters = gcCountersAt(lane, t + 1);
    expect(counters.stall).toBe(1);
    expect(counters.maxPauseMs ?? 0).toBeLessThan(1);
    expect(gcSummary(lane).maxPauseMs!).toBeLessThan(1);
  });
});
