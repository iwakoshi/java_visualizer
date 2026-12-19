import type { MemoryState } from '../../../engine/types';

export type Role = 'free' | 'eden' | 'survivor' | 'old';
const ROLES: Role[] = ['free', 'eden', 'survivor', 'old'];

/** Most cells a G1 grid or ZGC page map draws; above it, cells group several regions (pages). */
export const MAX_CELLS = 256;
/** ZGC small page size (JDK 25): objects up to 256 KB live in 2 MB pages. */
export const ZGC_PAGE_MB = 2;

/** Cells for `units` regions (pages): the smallest power-of-2 grouping that keeps the grid at MAX_CELLS or less. */
export function gridCells(heapMb: number, unitMb: number): { cells: number; perCell: number } {
  const units = Math.max(1, Math.round(heapMb / unitMb));
  let perCell = 1;
  while (units / perCell > MAX_CELLS) perCell *= 2;
  return { cells: Math.ceil(units / perCell), perCell };
}

/** Cell counts per role, proportional to occupancy, rounded by largest remainder so they sum to `cells`. */
function counts(heap: MemoryState['heap'], cells: number): Record<Role, number> {
  const total = heap.layout.heapMb;
  const used = { eden: heap.edenMb, survivor: heap.survivorMb, old: heap.oldMb };
  const sum = used.eden + used.survivor + used.old;
  const scale = sum > total ? total / sum : 1;            // never more than the heap, even with rounding noise
  const exact: Record<Role, number> = {
    eden: (used.eden * scale * cells) / total,
    survivor: (used.survivor * scale * cells) / total,
    old: (used.old * scale * cells) / total,
    free: 0,
  };
  exact.free = Math.max(0, cells - exact.eden - exact.survivor - exact.old);
  const out = Object.fromEntries(ROLES.map((r) => [r, Math.floor(exact[r])])) as Record<Role, number>;
  let left = cells - ROLES.reduce((n, r) => n + out[r], 0);
  const byRemainder = [...ROLES].sort((a, b) => (exact[b] - Math.floor(exact[b])) - (exact[a] - Math.floor(exact[a])));
  for (const r of byRemainder) { if (left <= 0) break; out[r]++; left--; }
  return out;
}

/** A fixed, irregular order of 0..cells-1 (sorted by an integer hash), so new regions land spread out, as G1's do. */
const scatterCache = new Map<number, number[]>();
function scatter(cells: number): number[] {
  const hit = scatterCache.get(cells);
  if (hit) return hit;
  const h = (i: number) => {
    let x = Math.imul(i + 1, 0x9e3779b1);
    x = Math.imul(x ^ (x >>> 15), 0x85ebca6b);
    return (x ^ (x >>> 13)) >>> 0;
  };
  const order = Array.from({ length: cells }, (_, i) => i).sort((a, b) => h(a) - h(b) || a - b);
  scatterCache.set(cells, order);
  return order;
}

/**
 * Role of every cell of a G1 region grid (or ZGC page map) for this heap (spec 2026-12-18-gc-phase §5.4).
 * Counts are proportional to occupancy. With `prev` of the same size, cells keep their role whenever that role's count
 * did not shrink; a shrinking role gives up its last cells, and a growing one takes freed cells in scatter order.
 */
export function regionRoles(heap: MemoryState['heap'], cells: number, prev?: Role[]): Role[] {
  const target = counts(heap, cells);
  const order = scatter(cells);
  const roles: Role[] = prev && prev.length === cells ? [...prev] : Array<Role>(cells).fill('free');
  const have = Object.fromEntries(ROLES.map((r) => [r, 0])) as Record<Role, number>;
  roles.forEach((r) => { have[r]++; });
  const pool = new Set<number>();
  for (const r of ROLES) {
    let extra = have[r] - target[r];
    for (let k = cells - 1; k >= 0 && extra > 0; k--) {
      const i = order[k];
      if (roles[i] === r) { pool.add(i); extra--; }
    }
  }
  const freed = order.filter((i) => pool.has(i));
  let next = 0;
  for (const r of ROLES) {
    for (let missing = target[r] - Math.min(have[r], target[r]); missing > 0; missing--) roles[freed[next++]] = r;
  }
  return roles;
}
