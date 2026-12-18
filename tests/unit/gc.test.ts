import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS } from '../../src/embed/params';
import * as C from '../../src/engine/constants';
import { createGc, startAllocMb, type GcModel } from '../../src/engine/gc';
import { heapLayout } from '../../src/engine/heap';
import type { Collector, Params, TimelineEvent } from '../../src/engine/types';
import { gcThreadCounts } from '../../src/flags/rules';

const P = (over: Partial<Params> = {}): Params => ({ ...DEFAULT_PARAMS, ...over });
const STEP = C.SIM_STEP_MS;
const COLLECTORS: Collector[] = ['serial', 'parallel', 'g1', 'zgc'];

/** Feeds `mbPerStep` to the model in `steps` consecutive steps starting at t = 0. */
function feed(gc: GcModel, steps: number, mbPerStep: number): void {
  for (let i = 0; i < steps; i++) gc.allocate(i * STEP, mbPerStep);
}

const freedSum = (events: TimelineEvent[]) => events.reduce((s, e) => s + Number(e.data.freedMb), 0);
const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

describe('createGc', () => {
  it('collects as many times as the step\'s allocation needs', () => {
    for (const collector of ['serial', 'parallel', 'g1'] as const) {
      const p = P({ ramGb: 1, load: 100000 });
      const { edenMb } = heapLayout(p);
      const gc = createGc('traditional', collector, p, 0);
      gc.allocate(1000, 5 * edenMb);
      const young = gc.events.filter((e) => e.kind === 'gc.young' || e.kind === 'gc.mixed');
      expect(young, collector).toHaveLength(5);
      expect(young[0].t).toBe(1000 + STEP);
      for (let i = 1; i < young.length; i++) {
        expect(young[i].t).toBeCloseTo(young[i - 1].t + Number(young[i - 1].data.durationMs), 9);
      }
      const h = gc.heap();
      expect(h.edenMb).toBeGreaterThanOrEqual(0);
      expect(h.edenMb).toBeLessThanOrEqual(edenMb);
      expect(Number.isNaN(h.edenMb + h.oldMb + h.survivorMb)).toBe(false);
    }
  });

  it('collects as many times as the step\'s allocation needs (ZGC: concurrent young cycles)', () => {
    const p = P({ ramGb: 1 });
    const { edenMb } = heapLayout(p);
    const gc = createGc('traditional', 'zgc', p, 0);
    gc.allocate(0, 5 * edenMb);
    const cycles = gc.events.filter((e) => e.kind === 'gc.concurrent' && e.data.cycle === 'young');
    expect(cycles).toHaveLength(5);
    expect(gc.heap().edenMb).toBeLessThanOrEqual(edenMb);
  });

  it('eden stays within its size after every call, with uneven allocations', () => {
    for (const collector of COLLECTORS) {
      const p = P({ ramGb: 1 });
      const { edenMb, survivorMb, oldMb } = heapLayout(p);
      const gc = createGc('traditional', collector, p, 30);
      for (let i = 0; i < 2000; i++) {
        gc.allocate(i * STEP, ((i * 37) % 11) * 7.3);
        const h = gc.heap();
        expect(h.edenMb).toBeGreaterThanOrEqual(0);
        expect(h.edenMb).toBeLessThanOrEqual(edenMb + 1e-9);
        expect(h.survivorMb).toBeLessThanOrEqual(survivorMb + 1e-9);
        expect(h.oldMb).toBeLessThanOrEqual(oldMb + 1e-9);
        expect(h.oldLiveMb).toBeLessThanOrEqual(h.oldMb + 1e-9);
      }
    }
  });

  it('conserves the allocated bytes', () => {
    for (const collector of COLLECTORS) {
      const gc = createGc('quarkus-jvm', collector, P({ ramGb: 1 }), 12);
      for (let i = 0; i < 3000; i++) {
        gc.allocate(i * STEP, 3 + ((i * 13) % 17));
        if (i % 97 === 0) {
          const h = gc.heap();
          expect(h.allocatedMb, collector).toBeCloseTo(h.edenMb + h.survivorMb + h.oldMb + freedSum(gc.events), 6);
        }
      }
      const h = gc.heap();
      expect(Math.abs(h.allocatedMb - (h.edenMb + h.survivorMb + h.oldMb + freedSum(gc.events)))).toBeLessThan(1e-6);
    }
  });

  it('seeds the heap from the startup allocation', () => {
    const p = P();
    const { edenMb } = heapLayout(p);
    const gc = createGc('traditional', 'g1', p, 40);
    const h = gc.heap();
    expect(h.oldMb).toBeCloseTo(C.START_LIVE_FRACTION * 40, 9);
    expect(h.oldLiveMb).toBeCloseTo(h.oldMb, 9);
    expect(h.edenMb).toBeCloseTo(Math.min(edenMb, 40 * (1 - C.START_LIVE_FRACTION)), 9);
    expect(gc.events).toHaveLength(0);
    // a huge startup allocation is capped at the eden size
    expect(createGc('traditional', 'g1', p, 5000).heap().edenMb).toBeLessThanOrEqual(edenMb);
  });

  it('startAllocMb follows the lane and the AOT cache', () => {
    const p = P({ beans: 100 });
    expect(startAllocMb('traditional', p)).toBeCloseTo(C.START_ALLOC_PER_BEAN_MB.traditional * 100, 9);
    expect(startAllocMb('traditional-aot', p)).toBeCloseTo(C.START_ALLOC_PER_BEAN_MB['traditional-aot'] * 100, 9);
    expect(startAllocMb('traditional-aot', P({ beans: 100, aotCache: 'rejected' }))).toBeCloseTo(C.START_ALLOC_PER_BEAN_MB.traditional * 100, 9);
    expect(startAllocMb('native', p)).toBe(0);
  });

  it('serial pause is longer than parallel for the same work', () => {
    const p = P({ cores: 4, ramGb: 2 });
    const { edenMb } = heapLayout(p);
    const pauses = (c: Collector) => {
      const gc = createGc('traditional', c, p, 0);
      feed(gc, 20, edenMb);
      return gc.events.filter((e) => e.kind === 'gc.young').map((e) => Number(e.data.durationMs));
    };
    const serial = pauses('serial');
    const parallel = pauses('parallel');
    expect(serial.length).toBe(parallel.length);
    serial.forEach((s, i) => expect(s).toBeGreaterThan(parallel[i]));
    const gc = createGc('traditional', 'parallel', p, 0);
    gc.allocate(0, edenMb);
    expect(gc.events[0].data.threads).toBe(gcThreadCounts('parallel', 4).parallel);
    const sgc = createGc('traditional', 'serial', p, 0);
    sgc.allocate(0, edenMb);
    expect(sgc.events[0].data.threads).toBe(1);
  });

  it('full GC only for serial and parallel', () => {
    const p = P({ ramGb: 1 });
    const { edenMb } = heapLayout(p);
    for (const collector of ['serial', 'parallel'] as const) {
      const gc = createGc('traditional', collector, p, 0);
      let sawFull = false;
      for (let i = 0; i < 400; i++) {
        const before = gc.events.length;
        gc.allocate(i * STEP, edenMb);
        const fresh = gc.events.slice(before);
        if (fresh.some((e) => e.kind === 'gc.full')) {
          sawFull = true;
          expect(gc.heap().oldMb).toBeCloseTo(gc.heap().oldLiveMb, 9);
        }
      }
      expect(sawFull, collector).toBe(true);
      expect(gc.heap().fullGcs).toBeGreaterThan(0);
      expect(gc.events.some((e) => e.kind === 'gc.mixed' || e.kind === 'gc.concurrent')).toBe(false);
    }

    const g1 = createGc('traditional', 'g1', p, 0);
    feed(g1, 400, edenMb);
    const kinds = g1.events.map((e) => e.kind);
    const mark = kinds.findIndex((k, i) => k === 'gc.concurrent' && g1.events[i].data.cycle === 'mark');
    expect(mark).toBeGreaterThanOrEqual(0);
    expect(g1.events[mark].data.pause).toBe(false);
    expect(kinds.indexOf('gc.mixed')).toBeGreaterThan(mark);
    expect(kinds).not.toContain('gc.full');
    expect(g1.heap().mixedGcs).toBeGreaterThan(0);
    expect(g1.heap().concurrentCycles).toBeGreaterThan(0);

    const z = createGc('traditional', 'zgc', p, 0);
    feed(z, 400, edenMb);
    expect(z.events.length).toBeGreaterThan(0);
    for (const e of z.events) {
      expect(e.kind).toBe('gc.concurrent');
      expect(e.data.pause).toBe(true);
      expect(Number(e.data.durationMs)).toBeLessThan(1);
    }
    expect(z.events.some((e) => e.data.cycle === 'young')).toBe(true);
    expect(z.events.some((e) => e.data.cycle === 'old')).toBe(true);
  });

  it('smaller heap collects more often', () => {
    for (const collector of COLLECTORS) {
      const youngCount = (ramGb: 1 | 4) => {
        const gc = createGc('traditional', collector, P({ ramGb }), 0);
        feed(gc, 600, 20);
        return gc.events.filter((e) => e.kind === 'gc.young' || e.kind === 'gc.mixed' || e.data.cycle === 'young').length;
      };
      expect(youngCount(1), collector).toBeGreaterThan(youngCount(4));
    }
  });

  it('step reports pauses and concurrent threads', () => {
    // A Serial full GC on a 1 GB heap lasts several steps.
    const p = P({ ramGb: 4 });
    const { edenMb } = heapLayout(p);
    const gc = createGc('traditional', 'serial', p, 0);
    feed(gc, 400, edenMb);
    const full = gc.events.find((e) => e.kind === 'gc.full')!;
    expect(full).toBeDefined();
    const fullMs = Number(full.data.durationMs);
    expect(fullMs).toBeGreaterThan(3 * STEP);
    const inside = Math.ceil(full.t / STEP) * STEP;   // first step that starts inside the pause
    expect(gc.step(inside).pausedMs).toBeCloseTo(STEP, 9);
    expect(gc.step(inside + STEP).pausedMs).toBeCloseTo(STEP, 9);

    // every step: pausedMs = Σ overlap of all pause intervals
    const pauses = gc.events.filter((e) => e.data.pause === true);
    const end = pauses[pauses.length - 1].t + Number(pauses[pauses.length - 1].data.durationMs) + STEP;
    for (let t = 0; t < end; t += STEP) {
      const want = pauses.reduce((s, e) => s + overlap(t, t + STEP, e.t, e.t + Number(e.data.durationMs)), 0);
      const got = gc.step(t);
      expect(got.pausedMs).toBeCloseTo(want, 9);
      expect(got.pausedMs).toBeLessThanOrEqual(STEP + 1e-9);
      expect(got.concurrentThreads).toBe(0);
      expect(got.barrier).toBe(0);
    }

    // G1: concurrent threads only inside the mark
    const g = createGc('traditional', 'g1', P({ ramGb: 1 }), 0);
    feed(g, 400, heapLayout(P({ ramGb: 1 })).edenMb);
    const marks = g.events.filter((e) => e.data.cycle === 'mark');
    expect(marks.length).toBeGreaterThan(0);
    const conc = gcThreadCounts('g1', 4).concurrent;
    for (let t = 0; t < 400 * STEP; t += STEP) {
      const busy = marks.reduce((s, e) => s + overlap(t, t + STEP, e.t, e.t + Number(e.data.durationMs)), 0);
      const got = g.step(t).concurrentThreads;
      if (busy === 0) expect(got).toBe(0);
      else expect(got).toBeCloseTo((conc * busy) / STEP, 9);
    }
    expect(g.step(0).barrier).toBe(C.G1_BARRIER);

    // ZGC: busy threads during its cycles
    const z = createGc('traditional', 'zgc', P({ ramGb: 1 }), 0);
    z.allocate(0, heapLayout(P({ ramGb: 1 })).edenMb);
    const cyc = z.events[0];
    expect(z.step(Math.floor(cyc.t / STEP) * STEP).concurrentThreads).toBeGreaterThan(0);
    expect(z.step(0).concurrentThreads).toBe(0);
    expect(z.step(0).barrier).toBe(C.ZGC_BARRIER);
    expect(C.BARRIER).toEqual({ serial: 0, parallel: 0, g1: C.G1_BARRIER, zgc: C.ZGC_BARRIER });
    expect(C.ZGC_BARRIER).toBeGreaterThan(C.G1_BARRIER);
  });

  it('events carry the agreed data and are sorted', () => {
    for (const collector of COLLECTORS) {
      const gc = createGc('traditional', collector, P({ ramGb: 1 }), 20);
      feed(gc, 600, 30);
      expect(gc.events.length).toBeGreaterThan(0);
      for (let i = 0; i < gc.events.length; i++) {
        const e = gc.events[i];
        expect(e).toMatchObject({ lane: 'traditional', phase: 'run', block: 'memory' });
        expect(e.data.collector).toBe(collector);
        for (const k of ['durationMs', 'freedMb', 'promotedMb', 'threads']) expect(Number.isFinite(e.data[k]), k).toBe(true);
        expect(typeof e.data.pause).toBe('boolean');
        if (e.kind === 'gc.concurrent') expect(['mark', 'young', 'old']).toContain(e.data.cycle);
        if (i > 0) expect(e.t).toBeGreaterThanOrEqual(gc.events[i - 1].t);
      }
    }
  });

  it('deterministic', () => {
    for (const collector of COLLECTORS) {
      const run = () => {
        const gc = createGc('quarkus-jvm', collector, P({ ramGb: 1 }), 15);
        for (let i = 0; i < 800; i++) gc.allocate(i * STEP, 10 + (i % 7) * 9);
        return { events: gc.events, heap: gc.heap() };
      };
      expect(run()).toEqual(run());
    }
  });
});

describe('createGc: ZGC cycles under heavy allocation', () => {
  it('dates every ZGC cycle within one step of the allocation that triggered it', () => {
    // 8 cores: ZGC keeps up with this open-loop feed, so no allocation stall pushes the cycles back (gcStall.test.ts)
    for (const ramGb of [1, 2] as const) {
      const p = P({ ramGb, load: 100000, cores: 8 });
      const gc = createGc('traditional', 'zgc', p, 0);
      for (let i = 0; i < 2400; i++) {
        const t = i * STEP;
        const before = gc.events.length;
        gc.allocate(t, 100);   // ~2 GB/s, as load=100000 open-loop
        for (const e of gc.events.slice(before)) {
          expect(e.t).toBeGreaterThanOrEqual(t + STEP);
          expect(e.t).toBeLessThan(t + 2 * STEP);
        }
      }
      expect(gc.events.some((e) => e.data.cycle === 'old')).toBe(true);
      expect(gc.events.some((e) => e.kind === 'gc.stall')).toBe(false);
      const h = gc.heap();
      expect(Math.abs(h.allocatedMb - (h.edenMb + h.survivorMb + h.oldMb + freedSum(gc.events)))).toBeLessThan(1e-6);
    }
  });
});

describe('createGc: ZGC concurrent work is conserved (final review, important 1a)', () => {
  // Open loop: no thread-ms is lost, whatever the queueing (integrated past the backlog on purpose). That the work is
  // also charged within the run, in the closed loop, is in gcStall.test.ts.
  it('busy thread-ms of the steps equal the thread-ms the cycles report, even when cycles land in an open window', () => {
    for (const ramGb of [1, 2] as const) {
      const p = P({ ramGb, load: 100000, cores: 16 });
      const gc = createGc('traditional', 'zgc', p, 0);
      feed(gc, 2400, 100);
      const cycles = gc.events.filter((e) => e.kind === 'gc.concurrent');
      const reported = cycles.reduce((a, e) => a + Number(e.data.concurrentMs) * Number(e.data.threads), 0);
      let busy = 0;
      for (let t = 0; t < 2400 * STEP + 600000; t += STEP) busy += gc.step(t).concurrentThreads * STEP;
      expect(busy / reported, `ram ${ramGb}`).toBeCloseTo(1, 6);
    }
  });

  it('each cycle says where its concurrent work runs: from concurrentFrom ≥ t, back to back, never overlapping', () => {
    const p = P({ ramGb: 2, load: 100000, cores: 16 });
    const gc = createGc('traditional', 'zgc', p, 0);
    feed(gc, 2400, 100);
    // old cycles have a queue of their own (generational ZGC collects old and young independently, JEP 439)
    const end = { young: -Infinity, old: -Infinity };
    const cycles = gc.events.filter((x) => x.kind === 'gc.concurrent');
    expect(cycles.some((e) => e.data.cycle === 'old')).toBe(true);
    for (const e of cycles) {
      const q = e.data.cycle === 'old' ? 'old' : 'young';
      const from = Number(e.data.concurrentFrom);
      expect(from).toBeGreaterThanOrEqual(e.t);
      expect(from).toBeGreaterThanOrEqual(end[q] - 1e-9);
      end[q] = from + Number(e.data.concurrentMs);
    }
  });
});
