import { NO_INLINE_C2_FACTOR, THIRD_TYPE_FACTOR } from './constants';
import type { C2Facts, MethodState, Params, Scenario, Tier } from './types';

/** HotSpot's names for the reasons, as the JDK logs them (never translated). */
export type DeoptReason = 'class_check' | 'bimorphic_or_optimized_type_check';

/** Whether this configuration ever runs C2. */
export function reachesC2(p: Pick<Params, 'tieredCompilation' | 'tieredStopAtLevel'>): boolean {
  return !p.tieredCompilation || p.tieredStopAtLevel === 4;
}

/** Receiver types that have arrived by run ms t, among the first `itemTypes`. */
export function typesSeen(c2: C2Facts, p: Pick<Params, 'itemTypes'>, t: number): number {
  return c2.receivers.slice(0, p.itemTypes).filter((r) => r.fromMs <= t).length;
}

/**
 * Why C2 code compiled knowing `known` types fails when `seen` have arrived; null when it holds.
 * Without inlining, code that knows two types already makes a real virtual call, so a third one breaks nothing.
 */
export function brokenBet(known: number, seen: number, p: Pick<Params, 'inlining'>): DeoptReason | null {
  if (known < 2 && seen >= 2) return 'class_check';
  if (known === 2 && seen >= 3 && p.inlining) return 'bimorphic_or_optimized_type_check';
  return null;
}

/**
 * Factor on COST_US for one call of `id` at `tier`, with `seen` types arrived.
 * Simplification (spec 2026-12-23-jit-details §7.1): the third type makes the virtual call dearer in any tier as soon as
 * it arrives, and the method that makes it only in C2 code. Measured, C1 code cost the same with 2 and 3 types; but the
 * model puts C1 closer to C2 than reality does, so without this the app would seem to get worse when C2 finishes.
 */
export function costFactor(id: string, tier: Tier, facts: { id: string; c2: C2Facts } | null, seen: number, p: Params): number {
  if (!reachesC2(p)) return 1;
  if (!p.inlining) return tier === 4 ? NO_INLINE_C2_FACTOR : 1;
  if (!facts || seen < 3) return 1;
  return id === facts.c2.virtualCall || (id === facts.id && tier === 4) ? THIRD_TYPE_FACTOR : 1;
}

/**
 * costFactor of the scenario's methods on a JVM lane, as a function of the run ms: the factor of each method at t.
 * Returns the same function until another type arrives: what a caller computed with it still holds.
 */
export function costFactorsAt(s: Scenario, p: Params): (t: number) => (m: MethodState) => number {
  const facts = s.hotMethods.flatMap(({ id, c2 }) => (c2 ? [{ id, c2 }] : []))[0] ?? null;
  let lastSeen = -1;
  let factorOf: (m: MethodState) => number = () => 1;
  return (t) => {
    const seen = facts ? typesSeen(facts.c2, p, t) : 0;
    if (seen === lastSeen) return factorOf;
    lastSeen = seen;
    factorOf = (m) => costFactor(m.id, m.tier as Tier, facts, seen, p);   // no 'aot' tier on a JVM lane
    return factorOf;
  };
}
