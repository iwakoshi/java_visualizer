import { SIM_STEP_MS } from './constants';
import type { LaneTimeline } from './types';

export interface GcSummary {
  /** Share of the run after readyMs spent in stop-the-world pauses, 0..100. */
  pausedPct: number;
  /** Longest pause in sim ms; null when the lane never paused. */
  maxPauseMs: number | null;
  /**
   * Events per kind. ZGC young cycles are `gc.concurrent` events and count only under `concurrent` here, although the
   * heap sample also adds them to `youngGcs`.
   */
  byKind: Record<'young' | 'full' | 'mixed' | 'concurrent', number>;
}

const KIND = { 'gc.young': 'young', 'gc.full': 'full', 'gc.mixed': 'mixed', 'gc.concurrent': 'concurrent' } as const;

/** GC totals of one lane over its run (spec 2026-12-18-gc-phase §5.2): "paused x% of the time · longest pause y ms". */
export function gcSummary(lane: LaneTimeline): GcSummary {
  const byKind = { young: 0, full: 0, mixed: 0, concurrent: 0 };
  let maxPauseMs: number | null = null;
  for (const e of lane.events) {
    if (e.phase !== 'run' || !(e.kind in KIND)) continue;
    byKind[KIND[e.kind as keyof typeof KIND]]++;
    if (e.data.pause === true) maxPauseMs = Math.max(maxPauseMs ?? 0, Number(e.data.durationMs));
  }
  let paused = 0;
  let steps = 0;
  for (const x of lane.samples) {
    if (x.t < lane.readyMs) continue;
    paused += x.gc.pausedMs;
    steps++;
  }
  return { pausedPct: steps > 0 ? (100 * paused) / (steps * SIM_STEP_MS) : 0, maxPauseMs, byKind };
}
