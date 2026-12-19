import type { LaneTimeline } from '../../../engine/types';

export interface GcCounters {
  young: number; full: number; mixed: number; concurrent: number;
  /** ZGC allocation stalls so far (not GC pauses: never in maxPauseMs). */
  stall: number;
  /** MB freed by the latest collection that freed something; null before any. */
  lastFreedMb: number | null;
  /** Longest stop-the-world GC pause so far, sim ms; null before any. Allocation stalls are not counted. */
  maxPauseMs: number | null;
}

const KIND = { 'gc.young': 'young', 'gc.full': 'full', 'gc.mixed': 'mixed', 'gc.concurrent': 'concurrent', 'gc.stall': 'stall' } as const;
type Kind = (typeof KIND)[keyof typeof KIND];

/** Running totals after each GC event of a lane (sorted by t), so a frame only binary-searches. */
interface Prefix { t: number[]; totals: GcCounters[] }
const cache = new WeakMap<LaneTimeline, Prefix>();

function prefix(lane: LaneTimeline): Prefix {
  let p = cache.get(lane);
  if (p) return p;
  p = { t: [], totals: [] };
  let cur: GcCounters = { young: 0, full: 0, mixed: 0, concurrent: 0, stall: 0, lastFreedMb: null, maxPauseMs: null };
  const evs = lane.events.filter((e) => e.phase === 'run' && e.kind in KIND).sort((a, b) => a.t - b.t);
  for (const e of evs) {
    const kind: Kind = KIND[e.kind as keyof typeof KIND];
    const freed = Number(e.data.freedMb);
    cur = {
      ...cur,
      [kind]: cur[kind] + 1,
      lastFreedMb: freed > 0 ? freed : cur.lastFreedMb,
      maxPauseMs: e.data.pause === true ? Math.max(cur.maxPauseMs ?? 0, Number(e.data.durationMs)) : cur.maxPauseMs,
    };
    p.t.push(e.t);
    p.totals.push(cur);
  }
  cache.set(lane, p);
  return p;
}

/**
 * Collections of a lane up to run ms `simMs` (spec 2026-12-18-gc-phase §5.4 counters), counted by event kind like
 * `gcSummary`: a ZGC cycle is one `concurrent`, never also a young collection.
 */
export function gcCountersAt(lane: LaneTimeline, simMs: number): GcCounters {
  const p = prefix(lane);
  let lo = 0;
  let hi = p.t.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (p.t[mid] <= simMs) lo = mid + 1; else hi = mid;
  }
  return lo === 0 ? { young: 0, full: 0, mixed: 0, concurrent: 0, stall: 0, lastFreedMb: null, maxPauseMs: null } : p.totals[lo - 1];
}
