import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS } from '../../src/embed/params';
import { PAUSE_MIN_STORY_MS } from '../../src/engine/constants';
import { gcSummary } from '../../src/engine/gcSummary';
import { simulate } from '../../src/engine/simulate';
import { stateAt } from '../../src/engine/state';
import { toStory } from '../../src/engine/timescale';
import type { LaneId, LaneTimeline, Params, Timeline, TimelineEvent } from '../../src/engine/types';
import { activeProcessorCount, gcThreadCounts } from '../../src/flags/rules';
import { shortThread, splitWaiting } from '../../src/ui/map/threads';
import { SCENARIOS } from '../../src/scenarios';

const s = SCENARIOS.orders;
const sim = (over: Partial<Params> = {}) => simulate(s, { ...DEFAULT_PARAMS, ...over });
const laneOf = (tl: Timeline, id: LaneId): LaneTimeline => tl.lanes.find((l) => l.lane === id)!;
const story = (tl: Timeline, simMs: number) => toStory('run', simMs, tl);
const pauses = (lane: LaneTimeline) => lane.events.filter((e) => e.kind.startsWith('gc.') && e.data.pause === true);
/** Story ms at which the pause `e` leaves the screen. */
const shownUntil = (tl: Timeline, e: TimelineEvent) =>
  Math.max(story(tl, e.t + Number(e.data.durationMs)), story(tl, e.t) + PAUSE_MIN_STORY_MS);

describe('gc pause in stateAt', () => {
  const tl = sim();
  const lane = laneOf(tl, 'quarkus-jvm');

  it('stretches a short young pause, stops the workers and puts GC threads on the cores', () => {
    expect(lane.collector).toBe('g1');
    const e = pauses(lane).find((x) => x.kind === 'gc.young' && x.t > 3000)!;
    expect(e).toBeDefined();
    expect(story(tl, e.t + Number(e.data.durationMs))).toBeLessThan(story(tl, e.t) + PAUSE_MIN_STORY_MS);
    const st = stateAt(tl, s, story(tl, e.t) + PAUSE_MIN_STORY_MS / 2).lanes['quarkus-jvm'];
    expect(st.gc.collector).toBe('g1');
    expect(st.gc.pause).toEqual({ kind: 'gc.young', durationMs: e.data.durationMs, stretched: true });
    const workers = st.threads.filter((th) => th.kind === 'app');
    expect(workers.length).toBeGreaterThan(0);
    workers.forEach((w) => { expect(w.core).toBeNull(); expect(w.paused).toBe(true); });
    const apc = activeProcessorCount(tl.params);
    const gcThreads = Math.min(apc, gcThreadCounts('g1', apc).parallel);
    for (let i = 0; i < gcThreads; i++) {
      const th = st.threads.find((x) => x.core === i)!;
      expect(th.kind).toBe('gc');
      expect(th.name).toBe(`GC Thread#${i}`);
    }
    expect(splitWaiting(st.threads, 0).waiting.some((th) => th.kind === 'app')).toBe(false);
  });

  it('names the Serial pause thread VM Thread on the native lane', () => {
    const native = laneOf(tl, 'native');
    expect(native.collector).toBe('serial');
    const e = pauses(native).find((x) => x.t > 3000)!;
    const st = stateAt(tl, s, story(tl, e.t) + 1).lanes.native;
    expect(st.gc.collector).toBe('serial');
    expect(st.gc.pause).not.toBeNull();
    expect(st.threads.filter((th) => th.kind === 'gc').map((th) => th.name)).toEqual(['VM Thread']);
    expect(st.threads.find((th) => th.core === 0)!.name).toBe('VM Thread');
  });

  it('pauses no thread outside a pause', () => {
    const list = pauses(lane).filter((x) => x.t > 3000);
    // a moment between two pauses, after the first left the screen
    const i = list.findIndex((x, k) => k + 1 < list.length && story(tl, list[k + 1].t) - shownUntil(tl, x) > 10);
    expect(i).toBeGreaterThanOrEqual(0);
    const gap = (shownUntil(tl, list[i]) + story(tl, list[i + 1].t)) / 2;
    const st = stateAt(tl, s, gap).lanes['quarkus-jvm'];
    expect(st.gc.pause).toBeNull();
    expect(st.threads.some((th) => th.paused)).toBe(false);
    expect(st.threads.some((th) => th.kind === 'app' && th.core !== null)).toBe(true);
    expect(st.threads.some((th) => th.name.startsWith('GC Thread'))).toBe(false);
  });

  it('has no gc pause during the build', () => {
    const st = stateAt(tl, s, 10).lanes['quarkus-jvm'];
    expect(st.gc.pause).toBeNull();
    expect(st.gc.concurrentThreads).toBe(0);
  });
});

describe('concurrent GC threads in stateAt', () => {
  it('shows ConcGCThreads G1 Conc threads during a G1 mark', () => {
    const tl = sim({ gc: 'g1', ramGb: 1, load: 100000 });
    const lane = laneOf(tl, 'quarkus-jvm');
    const mark = lane.events.find((e) => e.kind === 'gc.concurrent' && e.data.cycle === 'mark')!;
    expect(mark).toBeDefined();
    const mid = mark.t + Number(mark.data.durationMs) / 2;
    const st = stateAt(tl, s, story(tl, mid)).lanes['quarkus-jvm'];
    const conc = gcThreadCounts('g1', activeProcessorCount(tl.params)).concurrent;
    expect(st.gc.concurrentThreads).toBe(conc);
    const names = st.threads.filter((th) => th.name.startsWith('G1 Conc#'));
    expect(names).toHaveLength(conc);
    expect(names[0].name).toBe('G1 Conc#0');
    names.forEach((th) => expect(th.kind).toBe('gc'));
  });

  it('shows ZWorker threads during a ZGC cycle', () => {
    const tl = sim({ gc: 'zgc', ramGb: 1, load: 100000 });
    const lane = laneOf(tl, 'quarkus-jvm');
    const cyc = lane.events.find((e) => e.kind === 'gc.concurrent' && Number(e.data.concurrentMs) > 20)!;
    expect(cyc).toBeDefined();
    const mid = cyc.t + Number(cyc.data.concurrentMs) / 2;
    const st = stateAt(tl, s, story(tl, mid)).lanes['quarkus-jvm'];
    expect(st.gc.concurrentThreads).toBe(gcThreadCounts('zgc', activeProcessorCount(tl.params)).concurrent);
    expect(st.threads.some((th) => th.name === 'ZWorker#0' && th.kind === 'gc')).toBe(true);
    const names = st.threads.map((th) => th.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('more GC threads than cores: no core index past the CPUs and a finite thread list', () => {
    const tl = sim({ gc: 'parallel', cores: 256, load: 100000, ramGb: 1 });
    const lane = laneOf(tl, 'quarkus-jvm');
    const e = pauses(lane).find((x) => x.t > 3000)!;
    expect(e).toBeDefined();
    const st = stateAt(tl, s, story(tl, e.t) + 1).lanes['quarkus-jvm'];
    expect(st.gc.pause).not.toBeNull();
    expect(st.threads.length).toBeLessThan(1000);
    st.threads.forEach((th) => { if (th.core !== null) expect(th.core).toBeLessThan(256); });
    const cores = st.threads.filter((th) => th.core !== null).map((th) => th.core);
    expect(new Set(cores).size).toBe(cores.length);
    expect(st.threads.filter((th) => th.kind === 'gc')).toHaveLength(gcThreadCounts('parallel', 256).parallel);

    const few = sim({ gc: 'parallel', cores: 2, load: 100000, ramGb: 1, containerCpuLimit: 1 });
    const f = pauses(laneOf(few, 'quarkus-jvm')).find((x) => x.t > 3000)!;
    const fs = stateAt(few, s, story(few, f.t) + 1).lanes['quarkus-jvm'];
    fs.threads.forEach((th) => { if (th.core !== null) expect(th.core).toBeLessThan(1); });
  });
});

describe('GC thread labels', () => {
  it('shortens GC thread names for the miniature', () => {
    expect(['VM Thread', 'GC Thread#3', 'G1 Conc#0', 'ZWorker#1'].map(shortThread)).toEqual(['VM', 'GC#3', 'Conc#0', 'ZW#1']);
  });
});

describe('gcSummary', () => {
  it('returns 0% and no max pause at load=1', () => {
    const tl = sim({ load: 1 });
    for (const lane of tl.lanes) {
      const g = gcSummary(lane);
      expect(g.pausedPct).toBe(0);
      expect(g.maxPauseMs).toBeNull();
      expect(g.byKind).toEqual({ young: 0, full: 0, mixed: 0, concurrent: 0 });
    }
  });

  it('counts events by kind without double counting ZGC young cycles', () => {
    const tl = sim({ gc: 'zgc', ramGb: 1, load: 100000 });
    const lane = laneOf(tl, 'quarkus-jvm');
    const g = gcSummary(lane);
    const count = (k: string) => lane.events.filter((e) => e.kind === k).length;
    expect(g.byKind).toEqual({ young: count('gc.young'), full: count('gc.full'), mixed: count('gc.mixed'), concurrent: count('gc.concurrent') });
    expect(g.byKind.young).toBe(0);
    expect(g.byKind.concurrent).toBeGreaterThan(0);
    expect(g.maxPauseMs!).toBeLessThan(1);
  });

  it('gives the paused share of the run and the longest pause', () => {
    const tl = sim({ gc: 'serial', ramGb: 1, load: 100000 });
    const lane = laneOf(tl, 'quarkus-jvm');
    const g = gcSummary(lane);
    const run = lane.samples.filter((x) => x.t >= lane.readyMs);
    const paused = run.reduce((a, x) => a + x.gc.pausedMs, 0);
    expect(g.pausedPct).toBeCloseTo((100 * paused) / (run.length * 50), 9);
    expect(g.pausedPct).toBeGreaterThan(0);
    expect(g.pausedPct).toBeLessThan(100);
    expect(g.maxPauseMs).toBe(Math.max(...pauses(lane).map((e) => Number(e.data.durationMs))));
    expect(g.byKind.full).toBeGreaterThan(0);
  });
});
