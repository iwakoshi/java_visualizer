import type { JfrEvent, JfrRow } from '../../engine/jfr';
import { STORY_TOTAL_MS, toStory } from '../../engine/timescale';
import type { BlockId, Timeline } from '../../engine/types';
import { TIME_EPS_MS } from './window';

/** Which event the timeline shows, and where it leads. Pure. */

/** Latest event started by run ms t, or null. */
export function latestAt(events: JfrEvent[], t: number): JfrEvent | null {
  // sorted by start: the first one that has not started yet comes right after it
  let lo = 0;
  let hi = events.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (events[mid].start <= t + TIME_EPS_MS) lo = mid + 1;
    else hi = mid;
  }
  return events[lo - 1] ?? null;
}

/** Whole story ms at which `e` has started: what a shared link can hold. */
export function seekTarget(e: JfrEvent, tl: Timeline): number {
  return Math.min(STORY_TOTAL_MS, Math.ceil(toStory('run', e.start, tl) - 1e-9));
}

/**
 * The event `ev` names, or null when the lane has no such event or the clock is not at its start. So an `ev` left over
 * from another lane, setting or instant does not count. Events can start together: only `ev` tells them apart in a link.
 */
export function chosenEvent(ev: number | null, events: JfrEvent[], tl: Timeline, storyMs: number): JfrEvent | null {
  const e = ev === null ? undefined : events[ev];
  // a link's seconds may come back a float error away from whole ms
  return e && Math.abs(seekTarget(e, tl) - storyMs) < 1e-6 ? e : null;
}

const BLOCK: Record<JfrRow, BlockId> = {
  stopped: 'cpu', gc: 'memory', concurrent: 'memory', c1: 'engine', c2: 'engine', deopt: 'engine', classes: 'classloading',
};

/** Map block that explains the event. */
export const blockOf = (e: JfrEvent): BlockId => BLOCK[e.row];
