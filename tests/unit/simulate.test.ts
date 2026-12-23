import { describe, expect, it } from 'vitest';
import { ALL_LANES, DEFAULT_LANES } from '../../src/engine/lanes';
import { simulate } from '../../src/engine/simulate';
import { stateAt } from '../../src/engine/state';
import { STARTUP_SIM_MS, STORY_BUILD_MS, STORY_TOTAL_MS, toSim, toStory, withBuildScale } from '../../src/engine/timescale';
import { SCENARIOS } from '../../src/scenarios';
import type { LaneId, Params } from '../../src/engine/types';

const s = SCENARIOS.orders;
const base: Params = { cores: 4, containerCpuLimit: null, beans: 50, load: 1000, tieredCompilation: true, tieredStopAtLevel: 4, itemTypes: 2, inlining: true, gc: 'default', ramGb: 2, aotCache: 'accepted', threads: 'platform', ioMs: 0 };
const lanes: readonly LaneId[] = ALL_LANES;
const tl = simulate(s, base);

describe('simulate', () => {
  it('is deterministic', () => {
    expect(simulate(s, base)).toEqual(simulate(s, base));
  }, 15000);

  it('quarkus-jvm run segments carry warm-up labels interp, ..., warm (last)', () => {
    const labels = tl.lanes.find((l) => l.lane === 'quarkus-jvm')!.segments
      .filter((x) => x.phase === 'run' && x.label).map((x) => x.label);
    expect(labels[0]).toBe('interp');
    expect(labels[labels.length - 1]).toBe('warm');
    expect(labels.filter((l) => l === 'warm')).toHaveLength(1);
  });

  it('native has exactly one aot segment, from readyMs to runEndMs', () => {
    const lane = tl.lanes.find((l) => l.lane === 'native')!;
    const aot = lane.segments.filter((x) => x.label === 'aot');
    expect(aot).toHaveLength(1);
    expect(aot[0]).toMatchObject({ block: 'native-image', start: lane.readyMs, end: tl.runEndMs });
  });
});

describe('timescale', () => {
  it('hiding traditional-aot leaves the build scale of the v1 lanes untouched', () => {
    const v1Max = Math.max(...tl.lanes.filter((l) => DEFAULT_LANES.includes(l.lane)).map((l) => l.buildEndMs));
    expect(withBuildScale(tl, [...DEFAULT_LANES]).maxBuildMs).toBe(v1Max);
  });
  it('toStory inverts toSim', () => {
    for (const x of [0, 4000, 8000, 10000, 14000, 30000, 38000]) {
      const { phase, simMs } = toSim(x, tl);
      expect(Math.abs(toStory(phase, simMs, tl) - x)).toBeLessThanOrEqual(1);
    }
  });
  it('maps the three story ranges linearly', () => {
    expect(toSim(4000, tl)).toEqual({ phase: 'build', simMs: tl.maxBuildMs / 2 });
    expect(toSim(11000, tl)).toEqual({ phase: 'run', simMs: STARTUP_SIM_MS / 2 });
    expect(toSim(STORY_TOTAL_MS, tl)).toEqual({ phase: 'run', simMs: tl.runEndMs });
    expect(STORY_BUILD_MS).toBe(8000);
  });
});

describe('stateAt', () => {
  it('has no hidden state', () => {
    const a = stateAt(tl, s, 25000);
    stateAt(tl, s, 30000);
    stateAt(tl, s, 1000);
    expect(stateAt(tl, s, 25000)).toEqual(a);
  });
  it('clamps storyMs', () => {
    expect(stateAt(tl, s, -5)).toEqual(stateAt(tl, s, 0));
    expect(stateAt(tl, s, 1e9)).toEqual(stateAt(tl, s, STORY_TOTAL_MS));
  });
  it('is not ready with zero rps during build and ready at the end', () => {
    for (const x of [0, 3000, 7999]) {
      const st = stateAt(tl, s, x);
      for (const l of lanes) {
        expect(st.lanes[l].ready).toBe(false);
        expect(st.lanes[l].rps).toBe(0);
      }
    }
    const end = stateAt(tl, s, STORY_TOTAL_MS);
    for (const l of lanes) {
      expect(end.lanes[l].ready).toBe(true);
      expect(end.lanes[l].rps).toBeGreaterThan(0);
    }
  });
  it('shows run sample 0 methods during build', () => {
    const atRunStart = stateAt(tl, s, STORY_BUILD_MS);
    for (const x of [0, 4000, 7999]) {
      const st = stateAt(tl, s, x);
      for (const l of lanes) expect(st.lanes[l].methods).toEqual(atRunStart.lanes[l].methods);
    }
  });
  it('lastEvents are at most 5, ascending in t within a phase', () => {
    for (const x of [100, 5000, 9000, 12000, 20000, 38000]) {
      const st = stateAt(tl, s, x);
      for (const l of lanes) {
        const ev = st.lanes[l].lastEvents;
        expect(ev.length).toBeLessThanOrEqual(5);
        for (let i = 1; i < ev.length; i++) {
          if (ev[i].phase === ev[i - 1].phase) expect(ev[i].t).toBeGreaterThanOrEqual(ev[i - 1].t);
        }
      }
    }
  });
  it('lists workers and compiler threads; native only workers', () => {
    const st = stateAt(tl, s, 20000);
    expect(st.lanes.traditional.threads.map((t) => t.name)).toEqual(expect.arrayContaining(['worker-1', 'C1 CompilerThread0', 'C2 CompilerThread0']));
    expect(st.lanes.native.threads.every((t) => t.kind === 'app')).toBe(true);
    expect(st.lanes.native.threads).toHaveLength(8);
  });
  it('with 1 core and a compiling JIT thread, some worker waits (core null)', () => {
    const one = simulate(s, { ...base, cores: 1 });
    const lane = one.lanes.find((l) => l.lane === 'quarkus-jvm')!;
    const sample = lane.samples.find((x) => x.compilingThreads > 0)!;
    const st = stateAt(one, s, toStoryRun(sample.t, one));
    const th = st.lanes['quarkus-jvm'].threads;
    expect(th.some((t) => t.kind.startsWith('jit') && t.core === 0)).toBe(true);
    expect(th.filter((t) => t.kind === 'app').some((t) => t.core === null)).toBe(true);
  });
  it('simulates every lane in ALL_LANES, in order', () => {
    expect(simulate(SCENARIOS.orders, base).lanes.map((l) => l.lane)).toEqual([...ALL_LANES]);
  });
});

function toStoryRun(simMs: number, t: typeof tl): number {
  return toStory('run', simMs, t);
}
