import * as C from '../../engine/constants';
import type { LaneTimeline, MethodState, Params } from '../../engine/types';
import type { Lang } from '../../i18n/types';

export type Compiler = 'c1' | 'c2';
type TierOpts = Pick<Params, 'tieredCompilation' | 'tieredStopAtLevel'>;

/** A number with exactly `digits` decimals, in the reader's number format. */
export function fmtFixed(n: number, digits: number, lang: Lang): string {
  return n.toLocaleString(lang === 'pt' ? 'pt-BR' : 'en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** Compiler a queued method waits for, given its current tier (same rules as the engine's JIT model). */
export function pendingCompiler(tier: MethodState['tier'], p: TierOpts): Compiler {
  if (!p.tieredCompilation) return 'c2';
  return tier === 2 || tier === 3 ? 'c2' : 'c1';
}

/** One stretch of a counter bar: its share of the bar, the threshold at its end and how full it is (0..1). */
export interface CounterZone { share: number; threshold: number; fill: number }

/** Share of the bar given to the 0..200 stretch when the bar also shows the 5000 stretch. */
const TIER3_ZONE_SHARE = 0.25;

/**
 * Invocation-counter bar of a method: with tiered compilation, 0..200 (→ C1, tier 3) then 0..5000 counted
 * since entering tier 3 (→ C2, tier 4; 3000 for a method with the AOT cache's profile, which enters at tier 2); TieredStopAtLevel=1 stops at the first; without tiered, 0..6650 (→ C2).
 * `tier3Base` is the invocation count when the method entered tier 3.
 */
export function counterZones(m: Pick<MethodState, 'tier' | 'invocations' | 'profiled'>, tier3Base: number, p: TierOpts): CounterZone[] {
  const frac = (n: number, of: number) => Math.min(1, Math.max(0, n / of));
  if (!p.tieredCompilation) {
    return [{ share: 1, threshold: C.NO_TIERED_INVOCATION_THRESHOLD, fill: m.tier === 4 ? 1 : frac(m.invocations, C.NO_TIERED_INVOCATION_THRESHOLD) }];
  }
  const first = { threshold: C.TIER3_INVOCATION_THRESHOLD, fill: m.tier === 0 ? frac(m.invocations, C.TIER3_INVOCATION_THRESHOLD) : 1 };
  if (p.tieredStopAtLevel === 1) return [{ share: 1, ...first }];
  const secondThreshold = m.profiled ? C.AOT_PROFILED_TIER4_THRESHOLD : C.TIER4_INVOCATION_THRESHOLD;
  const second = m.tier === 0 ? 0 : m.tier === 4 ? 1 : frac(m.invocations - tier3Base, secondThreshold);
  return [
    { share: TIER3_ZONE_SHARE, ...first },
    { share: 1 - TIER3_ZONE_SHARE, threshold: secondThreshold, fill: second },
  ];
}

/** Run ms (sample times) at which method `id` entered tier 3 (or 2, with the AOT cache's profile), with its invocation count then. */
export function tier3Entries(lane: LaneTimeline, id: string): { t: number; base: number }[] {
  const idx = lane.samples[0]?.methods.findIndex((m) => m.id === id) ?? -1;
  if (idx < 0) return [];
  const out: { t: number; base: number }[] = [];
  let prev: MethodState['tier'] = 0;
  for (const s of lane.samples) {
    const m = s.methods[idx];
    const inC1 = m.tier === 2 || m.tier === 3;
    if (inC1 && prev !== m.tier) out.push({ t: s.t, base: m.invocations });
    prev = m.tier;
  }
  return out;
}

/** Latest value of a time-sorted list at run ms `simMs`, or null before the first. */
export function latestAt<T extends { t: number }>(xs: T[], simMs: number): T | null {
  let found: T | null = null;
  for (const x of xs) { if (x.t <= simMs) found = x; else break; }
  return found;
}

/** Illustrative: this app's compiled code fills at most this share of the reserved code cache. */
const CODE_CACHE_MAX_PCT = 40;
/** Illustrative code-cache use, growing with the share of methods (named and anonymous) with compiled code. */
export function codeCachePct(methods: MethodState[]): number {
  return methods.length ? Math.round((CODE_CACHE_MAX_PCT * methods.filter((m) => m.tier !== 0).length) / methods.length) : 0;
}
