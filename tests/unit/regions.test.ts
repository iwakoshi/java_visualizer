import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS } from '../../src/embed/params';
import { heapLayout } from '../../src/engine/heap';
import { memoryAt } from '../../src/engine/memory';
import { simulate } from '../../src/engine/simulate';
import type { MemoryState, Params } from '../../src/engine/types';
import { gcCountersAt } from '../../src/ui/map/memory/counters';
import { objectDots, TENURE_AGE } from '../../src/ui/map/memory/objects';
import { gridCells, regionRoles, type Role } from '../../src/ui/map/memory/regions';
import { SCENARIOS } from '../../src/scenarios';

type Heap = MemoryState['heap'];
const layout = heapLayout(DEFAULT_PARAMS);
function heap(over: Partial<Heap> = {}): Heap {
  return {
    edenMb: 0, survivorMb: 0, oldMb: 0, oldLiveMb: 0, youngGcs: 0, fullGcs: 0, mixedGcs: 0, concurrentCycles: 0, allocatedMb: 0,
    collector: 'g1', layout, imageHeapMb: null, gcIntervalMs: null, ...over,
  };
}
const count = (roles: Role[], r: Role) => roles.filter((x) => x === r).length;
const ROLES: Role[] = ['free', 'eden', 'survivor', 'old'];

describe('regionRoles', () => {
  const cases = [
    heap({ edenMb: 100, survivorMb: 10, oldMb: 200 }),
    heap({ edenMb: layout.edenMb, survivorMb: layout.survivorMb, oldMb: layout.oldMb }),
    heap({ edenMb: 0.4, survivorMb: 0.3, oldMb: 0.2 }),
    heap(),
  ];

  it('gives every cell a role, in proportion to occupancy within one cell', () => {
    for (const h of cases) {
      for (const cells of [7, 64, 256]) {
        const roles = regionRoles(h, cells);
        expect(roles).toHaveLength(cells);
        const exact = { eden: h.edenMb, survivor: h.survivorMb, old: h.oldMb };
        for (const [r, mb] of Object.entries(exact)) expect(Math.abs(count(roles, r as Role) - (mb / layout.heapMb) * cells)).toBeLessThan(1);
      }
    }
  });

  it('leaves the rest free: free cells = cells − used', () => {
    for (const h of cases) {
      const roles = regionRoles(h, 256);
      expect(count(roles, 'free')).toBe(256 - count(roles, 'eden') - count(roles, 'survivor') - count(roles, 'old'));
    }
  });

  it('keeps the cells of a role whose count did not shrink (no shuffling)', () => {
    const a = regionRoles(heap({ edenMb: 60, survivorMb: 10, oldMb: 100 }), 128);
    const b = regionRoles(heap({ edenMb: 80, survivorMb: 10, oldMb: 120 }), 128, a);
    for (const r of ['eden', 'survivor', 'old'] as Role[]) {
      a.forEach((role, i) => { if (role === r) expect(b[i]).toBe(r); });
    }
    // a young collection: eden empties, survivor and old grow; old cells stay where they were
    const c = regionRoles(heap({ edenMb: 0, survivorMb: 12, oldMb: 130 }), 128, b);
    expect(count(c, 'eden')).toBe(0);
    b.forEach((role, i) => { if (role === 'old') expect(c[i]).toBe('old'); });
    for (const r of ROLES) expect(count(c, r)).toBe(count(regionRoles(heap({ edenMb: 0, survivorMb: 12, oldMb: 130 }), 128), r));
  });

  it('ignores a prev of another size', () => {
    const prev = regionRoles(heap({ oldMb: 300 }), 64);
    expect(regionRoles(heap({ oldMb: 300 }), 128, prev)).toEqual(regionRoles(heap({ oldMb: 300 }), 128));
  });
});

describe('gridCells', () => {
  it('groups G1 regions so the grid stays at most 256 cells', () => {
    expect(gridCells(256, 1)).toEqual({ cells: 256, perCell: 1 });
    expect(gridCells(512, 1)).toEqual({ cells: 256, perCell: 2 });
    expect(gridCells(4096, 2)).toEqual({ cells: 256, perCell: 8 });
  });
});

describe('objectDots', () => {
  const max = 24;
  it('fills eden in proportion to its fill, capped at max', () => {
    expect(objectDots(heap({ edenMb: 0 }), 0, max).filter((d) => d.area === 'eden')).toHaveLength(0);
    expect(objectDots(heap({ edenMb: layout.edenMb / 2 }), 0, max).filter((d) => d.area === 'eden')).toHaveLength(12);
    expect(objectDots(heap({ edenMb: layout.edenMb * 3 }), 0, max).filter((d) => d.area === 'eden')).toHaveLength(max);
  });

  it('is deterministic and keeps ids while youngGcs stays the same', () => {
    const a = objectDots(heap({ edenMb: 40, youngGcs: 7, oldMb: 50 }), 1000, max);
    expect(objectDots(heap({ edenMb: 40, youngGcs: 7, oldMb: 50 }), 1000, max)).toEqual(a);
    const b = objectDots(heap({ edenMb: 80, youngGcs: 7, oldMb: 50 }), 1500, max);
    const ids = new Set(b.map((d) => d.id));
    a.forEach((d) => expect(ids.has(d.id)).toBe(true));
    expect(new Set(b.map((d) => d.id)).size).toBe(b.length);
  });

  it('lets a few eden objects survive a collection, keeping their id, and ages them toward old', () => {
    const before = objectDots(heap({ edenMb: layout.edenMb, youngGcs: 20 }), 0, max);
    const after = objectDots(heap({ edenMb: 0, youngGcs: 21 }), 0, max);
    const survivors = after.filter((d) => d.area === 'survivor' && d.age === 1);
    expect(survivors.length).toBeGreaterThan(0);
    expect(survivors.length).toBeLessThan(max / 2);
    const edenIds = new Set(before.filter((d) => d.area === 'eden').map((d) => d.id));
    survivors.forEach((d) => expect(edenIds.has(d.id)).toBe(true));
    after.filter((d) => d.area === 'survivor').forEach((d) => expect(d.age).toBeLessThanOrEqual(TENURE_AGE));
  });

  it('shows old objects in proportion to the old fill', () => {
    const empty = objectDots(heap({ youngGcs: 50, oldMb: 0 }), 0, max).filter((d) => d.area === 'old');
    const full = objectDots(heap({ youngGcs: 50, oldMb: layout.oldMb }), 0, max).filter((d) => d.area === 'old');
    expect(empty).toHaveLength(0);
    expect(full.length).toBeGreaterThan(0);
    full.forEach((d) => expect(d.age).toBeGreaterThan(TENURE_AGE));
  });
  it('G1 mixed collections also evacuate eden: they count as an epoch, so survivors keep aging', () => {
    const mixed = objectDots(heap({ edenMb: 30, youngGcs: 20, mixedGcs: 3, oldMb: 200 }), 0, max);
    expect(mixed).toEqual(objectDots(heap({ edenMb: 30, youngGcs: 23, mixedGcs: 0, oldMb: 200 }), 0, max));
    const before = objectDots(heap({ edenMb: 0, youngGcs: 20, mixedGcs: 0 }), 0, max).filter((d) => d.area === 'survivor');
    const after = objectDots(heap({ edenMb: 0, youngGcs: 20, mixedGcs: 1 }), 0, max).filter((d) => d.area === 'survivor');
    const ageOf = new Map(after.map((d) => [d.id, d.age]));
    for (const d of before) if (ageOf.has(d.id)) expect(ageOf.get(d.id)).toBe(d.age + 1);
  });
});

describe('gcCountersAt', () => {
  const s = SCENARIOS.orders;
  const sim = (over: Partial<Params>) => simulate(s, { ...DEFAULT_PARAMS, ...over });

  it('counts events by kind up to simMs, with the last freed MB and the longest pause so far', () => {
    const tl = sim({ gc: 'g1', ramGb: 1, load: 20000 });
    const lane = tl.lanes.find((l) => l.lane === 'traditional')!;
    const at = 60000;
    const gc = lane.events.filter((e) => e.phase === 'run' && e.kind.startsWith('gc.') && e.t <= at);
    const c = gcCountersAt(lane, at);
    expect(c.young).toBe(gc.filter((e) => e.kind === 'gc.young').length);
    expect(c.mixed).toBe(gc.filter((e) => e.kind === 'gc.mixed').length);
    expect(c.concurrent).toBe(gc.filter((e) => e.kind === 'gc.concurrent').length);
    expect(c.full).toBe(gc.filter((e) => e.kind === 'gc.full').length);
    expect(c.lastFreedMb).toBe(Number(gc.filter((e) => Number(e.data.freedMb) > 0).at(-1)!.data.freedMb));
    expect(c.maxPauseMs).toBe(Math.max(...gc.filter((e) => e.data.pause === true).map((e) => Number(e.data.durationMs))));
  });

  it('counts ZGC cycles once, as concurrent', () => {
    const tl = sim({ gc: 'zgc', ramGb: 1, load: 20000 });
    const lane = tl.lanes.find((l) => l.lane === 'traditional')!;
    const c = gcCountersAt(lane, tl.runEndMs);
    expect(c.young).toBe(0);
    expect(c.concurrent).toBeGreaterThan(0);
    expect(memoryAt(lane, s, tl.params, tl.runEndMs).heap.youngGcs).toBeGreaterThan(0);
  });

  it('has no freed MB and no max pause before any collection', () => {
    const tl = sim({ load: 1 });
    const lane = tl.lanes.find((l) => l.lane === 'traditional')!;
    const c = gcCountersAt(lane, 0);
    expect(c).toEqual({ young: 0, full: 0, mixed: 0, concurrent: 0, stall: 0, lastFreedMb: null, maxPauseMs: null });
  });
});
