import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS } from '../../src/embed/params';
import { simulate } from '../../src/engine/simulate';
import type { C2Facts, HotMethod, LaneId, LaneTimeline, Params, TimelineEvent } from '../../src/engine/types';
import { SCENARIOS } from '../../src/scenarios';
import { c2View, objectMbPerS } from '../../src/ui/map/c2View';

const hot = SCENARIOS.orders.hotMethods.find((h) => h.c2) as HotMethod & { c2: C2Facts };

/** The view at run ms `at`, or that long after the lane is ready. */
function view(over: Partial<Params>, at: number | { afterReady: number }, laneId: LaneId = 'quarkus-jvm') {
  const p: Params = { ...DEFAULT_PARAMS, ...over };
  const lane = simulate(SCENARIOS.orders, p).lanes.find((l) => l.lane === laneId)!;
  const runMs = typeof at === 'number' ? at : lane.readyMs + at.afterReady;
  return { readyMs: lane.readyMs, v: c2View(lane, hot, p, runMs) };
}

describe('c2View', () => {
  it('waits for C2 right after the app is ready, with only the first type seen', () => {
    const { v, readyMs } = view({}, { afterReady: 100 });
    expect(v).toEqual({
      status: 'waiting', known: 0, inlined: false, eliminated: false,
      seen: [{ className: 'Item', t: readyMs, outcome: 'first', reason: null }],
    });
  });

  it('compiled with one type: the loop object is eliminated', () => {
    expect(view({}, 39000).v).toMatchObject({ status: 'compiled', known: 1, inlined: true, eliminated: true });
  });

  it('just after the second type arrives: deopted by class_check, object allocated again', () => {
    const { v } = view({}, 40100);
    expect(v).toMatchObject({ status: 'deopted', known: 0, inlined: false, eliminated: false });
    expect(v.seen[1]).toEqual({ className: 'DiscountedItem', t: 40000, outcome: 'deopt', reason: 'class_check' });
  });

  it('recompiled knowing two types', () => {
    const { v } = view({}, 60000);
    expect(v).toMatchObject({ status: 'compiled', known: 2, eliminated: true });
    expect(v.seen).toHaveLength(2);
  });

  it('three types: a second deopt, then code that knows the three', () => {
    const { v } = view({ itemTypes: 3 }, 110000);
    expect(v).toMatchObject({ status: 'compiled', known: 3, eliminated: true });
    expect(v.seen[2]).toEqual({ className: 'GiftItem', t: 80000, outcome: 'deopt', reason: 'bimorphic_or_optimized_type_check' });
  });

  it('without inlining nothing is eliminated and the third type breaks no bet', () => {
    const { v } = view({ itemTypes: 3, inlining: false }, 110000);
    expect(v).toMatchObject({ status: 'compiled', inlined: false, eliminated: false });
    expect(v.seen.map((s) => s.outcome)).toEqual(['first', 'deopt', 'noBet']);
    expect(v.seen[2].reason).toBeNull();
  });

  it('1 CPU: the third type arrives before C2 has recompiled', () => {
    const { v } = view({ itemTypes: 3, cores: 1 }, 110000);
    expect(v.seen.map((s) => s.outcome)).toEqual(['first', 'deopt', 'beforeC2']);
  });

  it('lists no type before the app is ready, even past an arrival', () => {
    expect(view({ beans: 2000 }, 50000, 'traditional').v).toMatchObject({ status: 'waiting', seen: [] });
  });

  it('a type that arrived before the app was ready is seen when it gets ready', () => {
    const { v, readyMs } = view({ beans: 2000 }, { afterReady: 100 }, 'traditional');
    expect(readyMs).toBeGreaterThan(40000);
    expect(v.seen[1]).toEqual({ className: 'DiscountedItem', t: readyMs, outcome: 'beforeC2', reason: null });
  });

  it('C1 only: C2 never runs', () => {
    expect(view({ itemTypes: 3, tieredStopAtLevel: 1 }, 110000).v).toMatchObject({ status: 'noC2', known: 0, inlined: false, eliminated: false });
  });
});

describe('c2View at the step where a type arrives', () => {
  const ev = (t: number, kind: 'jit.compiled' | 'jit.deopt', data: TimelineEvent['data']): TimelineEvent =>
    ({ lane: 'quarkus-jvm', phase: 'run', t, kind, block: 'engine', data: { method: hot.id, ...data } });
  const lane = (events: TimelineEvent[]): LaneTimeline =>
    ({ lane: 'quarkus-jvm', buildEndMs: 0, readyMs: 400, segments: [], events, throughput: [], samples: [], collector: 'g1', compilations: [] });
  const second = (events: TimelineEvent[]) => c2View(lane(events), hot, DEFAULT_PARAMS, 40100);

  it('code ready just before the arrival did not know the type: deopt', () => {
    const v = second([ev(39999, 'jit.compiled', { tier: 4 }), ev(40000, 'jit.deopt', { tier: 0, reason: 'class_check' })]);
    expect(v.status).toBe('deopted');
    expect(v.seen[1]).toMatchObject({ outcome: 'deopt', reason: 'class_check' });
  });

  it('code ready exactly at the arrival already knows the type: no bet to undo', () => {
    const v = second([ev(40000, 'jit.compiled', { tier: 4 })]);
    expect(v).toMatchObject({ status: 'compiled', known: 2 });
    expect(v.seen[1]).toMatchObject({ outcome: 'beforeC2', reason: null });
  });
});

it('objectMbPerS is the bytes of one object per request, in MB/s', () => {
  expect(objectMbPerS(32, 1000)).toBeCloseTo(0.0305, 4);
});
