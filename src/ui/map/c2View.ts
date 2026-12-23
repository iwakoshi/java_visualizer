import { reachesC2, typesSeen, type DeoptReason } from '../../engine/bets';
import { SIM_STEP_MS } from '../../engine/constants';
import type { C2Facts, HotMethod, LaneTimeline, Params } from '../../engine/types';

export interface SeenType {
  className: string;
  t: number;            // run ms it reached the app: max(fromMs, readyMs)
  /** first: the initial type; deopt: broke a bet; beforeC2: no C2 code to break; noBet: C2 code without inlining that knew 2 types, already a virtual call that accepts any type. */
  outcome: 'first' | 'deopt' | 'beforeC2' | 'noBet';
  reason: DeoptReason | null;
}

export interface C2View {
  /** noC2: C2 never runs; waiting: tier 4 not reached yet; deopted: back from tier 4; compiled: in tier 4. */
  status: 'noC2' | 'waiting' | 'deopted' | 'compiled';
  known: number;        // types the current C2 code knows; 0 unless compiled
  inlined: boolean;     // compiled with inlining on
  eliminated: boolean;  // the loop object is not allocated: compiled with inlining on
  seen: SeenType[];     // empty before the lane is ready
}

/** What C2 has done with `hot` on a JVM lane by run ms `runMs` (negative before the run), and what each type that arrived did to its code. */
export function c2View(lane: LaneTimeline, hot: HotMethod & { c2: C2Facts }, p: Params, runMs: number): C2View {
  // C2 code of the method appearing (tier-4 compile) and going away (deopt), in order
  const changes = lane.events.filter((e) => e.phase === 'run' && e.t <= runMs && e.data.method === hot.id
    && (e.kind === 'jit.deopt' || (e.kind === 'jit.compiled' && e.data.tier === 4)));

  const seen = hot.c2.receivers.slice(0, p.itemTypes)
    .map(({ className, fromMs }) => ({ className, t: Math.max(fromMs, lane.readyMs) }))
    .filter(({ t }) => t <= runMs)
    .map(({ className, t }, i): SeenType => {
      if (i === 0) return { className, t, outcome: 'first', reason: null };
      const deopt = changes.find((e) => e.kind === 'jit.deopt' && e.t >= t && e.t < t + SIM_STEP_MS);
      if (deopt) return { className, t, outcome: 'deopt', reason: deopt.data.reason as DeoptReason };
      const live = changes.filter((e) => e.t < t).at(-1)?.kind === 'jit.compiled';
      return { className, t, outcome: live ? 'noBet' : 'beforeC2', reason: null };
    });

  const last = changes.at(-1);
  const status = !reachesC2(p) ? 'noC2' : !last ? 'waiting' : last.kind === 'jit.deopt' ? 'deopted' : 'compiled';
  const inlined = status === 'compiled' && p.inlining;
  return { status, known: last && status === 'compiled' ? typesSeen(hot.c2, p, last.t) : 0, inlined, eliminated: inlined, seen };
}

/** MB/s the loop object costs when it is allocated once per request. */
export function objectMbPerS(bytes: number, servedRps: number): number {
  return (bytes * servedRps) / 2 ** 20;
}
