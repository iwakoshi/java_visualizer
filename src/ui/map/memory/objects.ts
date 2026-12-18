import type { MemoryState } from '../../../engine/types';

export type DotArea = 'eden' | 'survivor' | 'old';
export interface ObjectDot { id: number; area: DotArea; age: number }

/** Illustrative tenuring age of the dots: after this many young collections a survivor moves to old. */
export const TENURE_AGE = 4;
/** Eden dots that may survive each young collection (most die: the weak generational hypothesis). */
const PICKS = 3;

/** Small deterministic integer hash (no Math.random: the same heap gives the same dots). */
function hash(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Eden slots of epoch `e` (the dots born after `e` young collections) that survive its collection, with their lifetime. */
function survivorsOf(e: number, max: number): { slot: number; life: number }[] {
  const out: { slot: number; life: number }[] = [];
  const used = new Set<number>();
  for (let k = 0; k < PICKS && used.size < max; k++) {
    let slot = hash(e, k) % max;
    while (used.has(slot)) slot = (slot + 1) % max;
    used.add(slot);
    // lifetime in collections survived: 1..TENURE_AGE, or TENURE_AGE + 1 for a long-lived object that gets promoted
    out.push({ slot, life: 1 + (hash(e, k + 101) % (TENURE_AGE + 1)) });
  }
  return out;
}

/**
 * Illustrative object dots of the heap at this instant (spec 2026-12-18-gc-phase §5.4), not 1:1 with real objects.
 * - eden: proportional to the eden fill, capped at `max`; ids `epoch · max + i`, so they survive while the epoch holds;
 * - survivor: a few dots of each of the last TENURE_AGE collections, keeping the id they had in eden, aging by one per
 *   collection until they die or move to old;
 * - old: proportional to the old fill, the latest promoted dots first (seed dots stand for what startup put there).
 * The epoch is youngGcs + mixedGcs: a G1 mixed collection evacuates eden too, so survivors age on it as well.
 * Deterministic from those counts and the fills; `_simMs` is not needed (eden fill already advances inside a step).
 */
export function objectDots(heap: MemoryState['heap'], _simMs: number, max: number): ObjectDot[] {
  if (max <= 0) return [];
  const n = heap.youngGcs + heap.mixedGcs;
  const { layout } = heap;
  const share = (used: number, size: number) => (size > 0 ? Math.min(1, Math.max(0, used / size)) : 0);
  const dots: ObjectDot[] = [];

  const eden = Math.min(max, Math.round(share(heap.edenMb, layout.edenMb) * max));
  for (let i = 0; i < eden; i++) dots.push({ id: n * max + i, area: 'eden', age: 0 });

  for (let age = 1; age <= TENURE_AGE && n - age >= 0; age++) {
    const e = n - age;
    for (const s of survivorsOf(e, max)) if (s.life >= age) dots.push({ id: e * max + s.slot, area: 'survivor', age });
  }

  const old = Math.round(share(heap.oldMb, layout.oldMb) * max);
  let placed = 0;
  for (let e = n - TENURE_AGE - 1; e >= 0 && placed < old; e--) {
    for (const s of survivorsOf(e, max)) {
      if (placed >= old) break;
      if (s.life > TENURE_AGE) { dots.push({ id: e * max + s.slot, area: 'old', age: n - e }); placed++; }
    }
  }
  for (let k = 0; placed < old; k++, placed++) dots.push({ id: -(k + 1), area: 'old', age: TENURE_AGE + 1 });
  return dots;
}
