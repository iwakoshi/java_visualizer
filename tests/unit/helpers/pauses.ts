import { DEFAULT_PARAMS } from '../../../src/embed/params';
import { stopsApp } from '../../../src/engine/gcSummary';
import { simulate } from '../../../src/engine/simulate';
import { stateAt } from '../../../src/engine/state';
import { STORY_TOTAL_MS, toStory } from '../../../src/engine/timescale';
import type { LaneId, Params, Timeline, TimelineEvent } from '../../../src/engine/types';
import { activeProcessorCount, gcThreadCounts } from '../../../src/flags/rules';
import { SCENARIOS } from '../../../src/scenarios';

const cache = new Map<string, Timeline>();
/** The orders timeline with `over` on top of the default params; simulated once per test file. */
export function sim(over: Partial<Params> = {}): Timeline {
  const key = JSON.stringify(over);
  if (!cache.has(key)) cache.set(key, simulate(SCENARIOS.orders, { ...DEFAULT_PARAMS, ...over }));
  return cache.get(key)!;
}

/** The timeline and the first run story ms (step 1) at which `lane` shows a pause. */
export function firstShownPause(lane: LaneId, over: Partial<Params>): { tl: Timeline; from: number } {
  const tl = sim(over);
  for (let ms = Math.ceil(toStory('run', 0, tl)); ms < STORY_TOTAL_MS; ms++) {
    if (stateAt(tl, SCENARIOS.orders, ms).lanes[lane].gc.pause) return { tl, from: ms };
  }
  throw new Error(`no shown pause in ${lane}`);
}

/** `tl` with `extra` run events added to one lane, kept in (phase, t) order. */
export function withEvents(tl: Timeline, lane: LaneId, extra: TimelineEvent[]): Timeline {
  const order = (a: TimelineEvent, b: TimelineEvent) => (a.phase === b.phase ? a.t - b.t : a.phase === 'build' ? -1 : 1);
  return { ...tl, lanes: tl.lanes.map((l) => (l.lane === lane ? { ...l, events: [...l.events, ...extra].sort(order) } : l)) };
}

/**
 * A ZGC timeline with a synthetic 300 ms allocation stall at run ms `t` of the traditional lane, before the lane's first
 * stop: the first stop is always shown (display thinning keeps it).
 */
export function timelineWithStall(): { tl: Timeline; t: number } {
  const base = sim({ gc: 'zgc', load: 100000, ramGb: 1, cores: 8 });
  const lane = base.lanes.find((l) => l.lane === 'traditional')!;
  const first = lane.events.find((e) => e.phase === 'run' && stopsApp(e))!;
  const t = Math.max(lane.readyMs, first.t - 400);
  const threads = gcThreadCounts('zgc', activeProcessorCount(base.params)).concurrent;
  const stall: TimelineEvent = { lane: 'traditional', phase: 'run', t, kind: 'gc.stall', block: 'memory', data: { collector: 'zgc', pause: false, durationMs: 300, freedMb: 0, promotedMb: 0, threads } };
  return { tl: withEvents(base, 'traditional', [stall]), t };
}
