import { describe, expect, it } from 'vitest';
import * as C from '../../src/engine/constants';
import { countRecorded, jfrEvents, jfrRows, notRecorded, type Recording } from '../../src/engine/jfr';
import { runJit } from '../../src/engine/jit';
import { buildLane } from '../../src/engine/startup';
import type { LaneId, Params, Timeline } from '../../src/engine/types';
import { SCENARIOS } from '../../src/scenarios';
import { sim, timelineWithStall } from './helpers/pauses';

const lane = (tl: Timeline, id: LaneId) => tl.lanes.find((l) => l.lane === id)!;
const CONFIGS: Partial<Params>[] = [{}, { cores: 1 }, { load: 100000, cores: 32 }, { tieredStopAtLevel: 1 }];

describe('compilations', () => {
  it('has one compilation per jit.compiled, ending with it (rule 2)', () => {
    for (const over of CONFIGS) {
      for (const l of sim(over).lanes) {
        const done = l.events.filter((e) => e.kind === 'jit.compiled').map((e) => [e.data.method, e.data.tier, e.t].join());
        expect(l.compilations.map((c) => [c.method, c.tier, c.end].join()).sort()).toEqual(done.sort());
        for (const c of l.compilations) {
          expect(c.enqueuedAt).toBeLessThanOrEqual(c.start);
          expect(c.start).toBeLessThan(c.end);
        }
      }
    }
  });

  it('durations are the model\'s, without the queue', () => {
    const of = (over: Partial<Params>, c: 'c1' | 'c2') => lane(sim(over), 'traditional').compilations.filter((x) => x.compiler === c).map((x) => x.end - x.start);
    for (const list of [of({}, 'c1'), of({}, 'c2'), of({ cores: 1 }, 'c2')]) expect(list.length).toBeGreaterThan(0);
    for (const d of of({}, 'c1')) expect(d).toBeCloseTo(50, 6);
    for (const d of of({}, 'c2')) expect(d).toBeCloseTo(400, 6);
    for (const d of of({ cores: 1 }, 'c2')) expect(d).toBeCloseTo(1200, 6);
  });

  it('a compiler thread never overlaps itself, and nothing ends after the run (rules 3 and 4)', () => {
    for (const over of CONFIGS) {
      const tl = sim(over);
      for (const l of tl.lanes) {
        const lastEnd = new Map<string, number>();
        for (const c of [...l.compilations].sort((a, b) => a.start - b.start)) {
          const thread = `${c.compiler}-${c.thread}`;
          expect(c.start).toBeGreaterThanOrEqual(lastEnd.get(thread) ?? 0);
          expect(c.end).toBeLessThanOrEqual(tl.runEndMs);
          lastEnd.set(thread, c.end);
        }
      }
    }
    // a run cut short leaves work in the queue and on the threads: none of it is listed
    const s = SCENARIOS.orders;
    const p = { ...sim().params, cores: 1 };
    const { readyMs } = buildLane('traditional', s, p);
    const full = runJit('traditional', s, p, readyMs, C.RUN_END_MS).compilations;
    const first = full.find((c) => c.compiler === 'c2')!;
    const cut = (first.start + first.end) / 2;
    const short = runJit('traditional', s, p, readyMs, cut);
    expect(short.compilations).toEqual(full.filter((c) => c.end <= cut));
    expect(short.compilations.length).toBeLessThan(short.events.filter((e) => e.kind === 'jit.enqueue').length);
  });
});

describe('jfrEvents', () => {
  it('a pause is arrival plus GC (rule 5)', () => {
    const l = lane(sim({}), 'traditional');
    const src = l.events.filter((e) => e.data.pause === true);
    const sp = jfrEvents(l).filter((e) => e.name === 'jdk.SafepointBegin');
    const gc = jfrEvents(l).filter((e) => e.name === 'jdk.GCPhasePause');
    expect(sp).toHaveLength(src.length);
    src.forEach((e, i) => {
      expect(sp[i].end).toBeCloseTo(gc[i].start, 9);
      expect(gc[i].end - sp[i].start).toBeCloseTo(Number(e.data.durationMs), 9);
      expect(sp[i].stopEnd).toBeCloseTo(gc[i].end, 9);
    });
  });

  it('is sorted by start, numbered in that order and cached per lane', () => {
    const l = lane(sim({}), 'traditional');
    const ev = jfrEvents(l);
    expect(ev.map((e) => e.id)).toEqual(ev.map((_, i) => i));
    expect(ev.every((e, i) => i === 0 || ev[i - 1].start <= e.start)).toBe(true);
    expect(jfrEvents(l)).toBe(ev);
  });

  it('a compilation carries what was inlined at its end', () => {
    const l = lane(sim({}), 'traditional');
    const comps = jfrEvents(l).filter((e) => e.name === 'jdk.Compilation');
    expect(comps.map((e) => e.compilation)).toEqual(expect.arrayContaining(l.compilations));
    expect(comps.flatMap((e) => e.inlined ?? []).length).toBe(l.events.filter((e) => e.kind === 'jit.inline').length);
    for (const e of comps) {
      const inlined = l.events.filter((x) => x.kind === 'jit.inline' && x.data.method === e.compilation!.method && x.t === e.end).map((x) => x.data.inlined);
      expect(e.inlined).toEqual(inlined.length ? inlined : undefined);
      expect(e.row).toBe(e.compilation!.compiler);
      expect(e.track).toBe(e.compilation!.thread);
    }
  });

  it('a ZGC cycle gives a pause pair and a concurrent phase; a stall has no arrival', () => {
    const { tl, t } = timelineWithStall();
    const l = lane(tl, 'traditional');
    const ev = jfrEvents(l);
    const cycles = l.events.filter((e) => e.kind === 'gc.concurrent');
    expect(new Set(cycles.map((e) => e.data.cycle))).toEqual(new Set(['young', 'old']));
    for (const c of cycles) {
      const of = ev.filter((e) => e.source === c);
      expect(of.map((e) => e.name).sort()).toEqual(['jdk.GCPhaseConcurrent', 'jdk.GCPhasePause', 'jdk.SafepointBegin']);
      const conc = of.find((e) => e.name === 'jdk.GCPhaseConcurrent')!;
      expect(conc.row).toBe('concurrent');
      expect(conc.start).toBe(c.data.concurrentFrom);
      expect(conc.end).toBe(Number(c.data.concurrentFrom) + Number(c.data.concurrentMs));
      expect(conc.track).toBe(c.data.cycle === 'old' ? 1 : 0);
    }
    const stall = ev.filter((e) => e.source?.kind === 'gc.stall' && e.start === t);
    expect(stall.map((e) => [e.name, e.row, e.end - e.start])).toEqual([['jdk.ZAllocationStall', 'stopped', 300]]);
  });

  it('a G1 mark is only a concurrent phase', () => {
    const l = lane(sim({ gc: 'g1', load: 100000, ramGb: 1, cores: 8 }), 'traditional');
    const marks = l.events.filter((e) => e.kind === 'gc.concurrent');
    expect(marks.length).toBeGreaterThan(0);
    for (const m of marks) {
      expect(jfrEvents(l).filter((e) => e.source === m).map((e) => [e.name, e.start, e.end]))
        .toEqual([['jdk.GCPhaseConcurrent', m.t, m.t + Number(m.data.durationMs)]]);
    }
  });

  it('native has only the stopped and gc rows', () => {
    expect(jfrRows('native')).toEqual(['stopped', 'gc']);
    expect(jfrRows('traditional')).toEqual(['stopped', 'gc', 'concurrent', 'c1', 'c2', 'deopt', 'classes']);
    const l = lane(sim({}), 'native');
    expect(l.compilations).toEqual([]);
    expect(jfrEvents(l).length).toBeGreaterThan(0);
    expect(new Set(jfrEvents(l).map((e) => e.row))).toEqual(new Set(['stopped', 'gc']));
  });
});

describe('recording', () => {
  it('counts what each recording keeps (rules 6 to 8)', () => {
    const ev = jfrEvents(lane(sim({}), 'traditional'));
    const c2 = ev.filter((e) => e.row === 'c2').length;
    expect(countRecorded(ev, 'all')).toEqual({ recorded: 174, left: 0 });
    expect(countRecorded(ev, 'default')).toEqual({ recorded: 18, left: 156 });
    expect(countRecorded(ev, 'profile')).toEqual({ recorded: 35 + c2, left: 174 - 35 - c2 });
  });

  it('with 1 CPU, default keeps C2 compilations and profile keeps both', () => {
    const ev = jfrEvents(lane(sim({ cores: 1 }), 'traditional'));
    const kept = (rec: Recording) => new Set(ev.filter((e) => e.name === 'jdk.Compilation' && !notRecorded(e, rec)).map((e) => e.row));
    expect([...kept('default')]).toEqual(['c2']);
    expect([...kept('profile')].sort()).toEqual(['c1', 'c2']);
  });

  it('says why: class loads are off, short compilations are below the limit', () => {
    const ev = jfrEvents(lane(sim({}), 'traditional'));
    const load = ev.find((e) => e.name === 'jdk.ClassLoad')!;
    const c1 = ev.find((e) => e.row === 'c1')!;
    const arrival = ev.find((e) => e.name === 'jdk.SafepointBegin')!;
    expect(notRecorded(load, 'all')).toBeNull();
    expect(notRecorded(load, 'default')).toEqual({ why: 'off' });
    expect(notRecorded(load, 'profile')).toEqual({ why: 'off' });
    expect(notRecorded(c1, 'default')).toEqual({ why: 'short', limitMs: 1000 });
    expect(notRecorded(c1, 'profile')).toEqual({ why: 'short', limitMs: 100 });
    expect(notRecorded(arrival, 'default')).toEqual({ why: 'short', limitMs: 10 });
    expect(notRecorded(arrival, 'profile')).toBeNull();
    // a duration a float error short of the limit is still recorded
    expect(notRecorded({ ...c1, start: 0, end: 100 - 1e-9 }, 'profile')).toBeNull();
  });
});
