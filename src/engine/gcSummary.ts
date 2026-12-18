import { SIM_STEP_MS } from './constants';
import type { LaneTimeline, TimelineEvent } from './types';

/**
 * Whether a gc.* event stops the app: a GC pause (`pause`) or a ZGC allocation stall. A stall is not a GC pause (it is
 * left out of the longest pause and of rule 4), but the workers do stop, so the screen and the compare marks show it.
 */
export const stopsApp = (e: TimelineEvent): boolean => e.data.pause === true || e.kind === 'gc.stall';

export interface GcSummary {
  /** Share of the run after readyMs spent in stop-the-world GC pauses, 0..100 (ZGC allocation stalls excluded). */
  pausedPct: number;
  /** Share of the run after readyMs spent in ZGC allocation stalls, 0..100 (0 for every other collector). */
  stalledPct: number;
  /** Longest GC pause in sim ms; null when the lane never paused. Allocation stalls are not GC pauses: not counted. */
  maxPauseMs: number | null;
  /**
   * Events per kind. ZGC young cycles are `gc.concurrent` events and count only under `concurrent` here, although the
   * heap sample also adds them to `youngGcs`.
   */
  byKind: Record<'young' | 'full' | 'mixed' | 'concurrent' | 'stall', number>;
}

const KIND = { 'gc.young': 'young', 'gc.full': 'full', 'gc.mixed': 'mixed', 'gc.concurrent': 'concurrent', 'gc.stall': 'stall' } as const;

/** GC totals of one lane over its run (spec 2026-12-18-gc-phase §5.2): "paused x% of the time · longest pause y ms". */
export function gcSummary(lane: LaneTimeline): GcSummary {
  const byKind = { young: 0, full: 0, mixed: 0, concurrent: 0, stall: 0 };
  let maxPauseMs: number | null = null;
  for (const e of lane.events) {
    if (e.phase !== 'run' || !(e.kind in KIND)) continue;
    byKind[KIND[e.kind as keyof typeof KIND]]++;
    if (e.data.pause === true) maxPauseMs = Math.max(maxPauseMs ?? 0, Number(e.data.durationMs));
  }
  let paused = 0;
  let stalled = 0;
  let steps = 0;
  for (const x of lane.samples) {
    if (x.t < lane.readyMs) continue;
    paused += x.gc.pausedMs - x.gc.stalledMs;
    stalled += x.gc.stalledMs;
    steps++;
  }
  const pct = (ms: number) => (steps > 0 ? (100 * ms) / (steps * SIM_STEP_MS) : 0);
  return { pausedPct: pct(paused), stalledPct: pct(stalled), maxPauseMs, byKind };
}
