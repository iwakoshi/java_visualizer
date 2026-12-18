import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS } from '../../src/embed/params';
import * as C from '../../src/engine/constants';
import { ALL_LANES } from '../../src/engine/lanes';
import { heapLayout } from '../../src/engine/heap';
import { memoryAt, SEGMENT_OF } from '../../src/engine/memory';
import { simulate } from '../../src/engine/simulate';
import { stateAt } from '../../src/engine/state';
import { STORY_BUILD_MS, toStory } from '../../src/engine/timescale';
import type { LaneId, LaneTimeline, Params, Timeline } from '../../src/engine/types';
import { SCENARIOS } from '../../src/scenarios';

const s = SCENARIOS.orders;
const sim = (over: Partial<Params> = {}) => simulate(s, { ...DEFAULT_PARAMS, ...over });
const laneOf = (tl: Timeline, id: LaneId): LaneTimeline => tl.lanes.find((l) => l.lane === id)!;
const at = (tl: Timeline, id: LaneId, simMs: number) => memoryAt(laneOf(tl, id), s, tl.params, simMs);
const instants = (tl: Timeline, n = 50) => Array.from({ length: n + 1 }, (_, i) => (i / n) * tl.runEndMs);
const hotIds = new Set(s.hotMethods.map((h) => h.id));

const HL = heapLayout(DEFAULT_PARAMS);
const tl = sim();

describe('metaspace', () => {
  it('grows with loaded classes and stops', () => {
    const lane = laneOf(tl, 'traditional');
    expect(at(tl, 'traditional', 0).metaspaceMb).toBe(C.METASPACE_BASE_MB);
    const full = C.METASPACE_BASE_MB + C.METASPACE_PER_BEAN_MB * DEFAULT_PARAMS.beans;
    expect(at(tl, 'traditional', lane.readyMs).metaspaceMb).toBeCloseTo(full, 9);
    expect(at(tl, 'traditional', tl.runEndMs).metaspaceMb).toBeCloseTo(full, 9);
    const series = instants(tl).map((t) => at(tl, 'traditional', t).metaspaceMb!);
    series.slice(1).forEach((v, i) => expect(v).toBeGreaterThanOrEqual(series[i]));
  });

  it('does not exist on native, nor the code cache', () => {
    const m = at(tl, 'native', tl.runEndMs);
    expect(m.metaspaceMb).toBeNull();
    expect(m.codeCache).toBeNull();
  });
});

describe('code cache', () => {
  it('holds one live blob per compiled hot method, in its segment', () => {
    const lane = laneOf(tl, 'traditional');
    const m = at(tl, 'traditional', tl.runEndMs);
    const last = lane.samples.at(-1)!;
    const compiled = last.methods.filter((x) => hotIds.has(x.id) && typeof x.tier === 'number' && x.tier >= 1);
    expect(compiled.length).toBeGreaterThan(0);
    for (const meth of compiled) {
      const live = m.codeCache!.blobs.filter((b) => b.method === meth.id && !b.discarded);
      expect(live).toHaveLength(1);
      expect(live[0].tier).toBe(meth.tier);
      expect(live[0].segment).toBe(SEGMENT_OF[meth.tier as 1 | 2 | 3 | 4]);
    }
  });

  it('discards the old blob on tier-up and on deopt, then drops it', () => {
    const lane = laneOf(tl, 'traditional');
    const id = 'PriceCalculator.total';
    const c2 = lane.events.find((e) => e.kind === 'jit.compiled' && e.data.method === id && e.data.tier === 4)!;
    const right = at(tl, 'traditional', c2.t);
    expect(right.codeCache!.blobs.some((b) => b.method === id && b.tier === 3 && b.discarded)).toBe(true);
    const later = at(tl, 'traditional', c2.t + C.CODE_DISCARD_VISIBLE_MS + 1);
    expect(later.codeCache!.blobs.some((b) => b.method === id && b.tier === 3)).toBe(false);
    const deopt = lane.events.find((e) => e.kind === 'jit.deopt' && e.data.method === id)!;
    const after = at(tl, 'traditional', deopt.t);
    expect(after.codeCache!.blobs.some((b) => b.method === id && b.tier === 4 && b.discarded)).toBe(true);
    expect(after.codeCache!.blobs.some((b) => b.method === id && !b.discarded)).toBe(false);
  });

  it('puts tier 2 code in profiled with the AOT cache accepted; rejected equals traditional', () => {
    const t2 = laneOf(tl, 'traditional-aot').events.find((e) => e.kind === 'jit.compiled' && e.data.tier === 2 && hotIds.has(String(e.data.method)))!;
    const m = at(tl, 'traditional-aot', t2.t);
    expect(m.codeCache!.blobs.some((b) => b.tier === 2 && b.segment === 'profiled')).toBe(true);
    const rej = sim({ aotCache: 'rejected' });
    for (const t of instants(rej, 10)) expect(at(rej, 'traditional-aot', t)).toEqual(at(rej, 'traditional', t));
  });

  it('stop at level 1 keeps tier 1 in non-profiled; no tiered compiles straight to tier 4', () => {
    const l1 = sim({ tieredStopAtLevel: 1 });
    const b1 = at(l1, 'traditional', l1.runEndMs).codeCache!.blobs;
    expect(b1.length).toBeGreaterThan(0);
    b1.forEach((b) => { expect(b.tier).toBe(1); expect(b.segment).toBe('non-profiled'); });
    const nt = sim({ tieredCompilation: false });
    const b4 = at(nt, 'traditional', nt.runEndMs).codeCache!.blobs;
    expect(b4.length).toBeGreaterThan(0);
    b4.forEach((b) => expect(b.tier).toBe(4));
  });

  it('counts the other compiled methods per segment', () => {
    const lane = laneOf(tl, 'traditional');
    const last = lane.samples.at(-1)!;
    const anon = last.methods.filter((x) => x.id.startsWith('anon-'));
    const m = at(tl, 'traditional', tl.runEndMs);
    const expected = { profiled: 0, 'non-profiled': 0 };
    anon.forEach((x) => { if (typeof x.tier === 'number' && x.tier >= 1) expected[SEGMENT_OF[x.tier as 1 | 2 | 3 | 4]]++; });
    expect(m.codeCache!.others).toEqual(expected);
  });

  it('never exceeds the segment sizes', () => {
    const big = sim({ beans: 2000, load: 100000 });
    for (const id of ['traditional', 'traditional-aot', 'quarkus-jvm'] as const) {
      for (const t of instants(big, 20)) {
        const used = at(big, id, t).codeCache!.usedMb;
        expect(used['non-nmethods']).toBe(C.NON_NMETHODS_USED_MB);
        (['non-nmethods', 'profiled', 'non-profiled'] as const).forEach((seg) => expect(used[seg]).toBeLessThanOrEqual(C.CODE_SEGMENT_MB[seg]));
      }
    }
  });
});

describe('heap', () => {
  it('follows the allocation in a sawtooth', () => {
    for (const id of ALL_LANES) {
      for (const t of instants(tl, 30)) {
        const h = at(tl, id, t).heap;
        expect(h.youngGcs).toBe(Math.floor(h.allocatedMb / HL.edenMb));
        expect(h.edenMb).toBeCloseTo(h.allocatedMb - h.youngGcs * HL.edenMb, 6);
      }
      expect(at(tl, id, tl.runEndMs).heap.youngGcs).toBeGreaterThanOrEqual(3);
    }
  });

  it('never exceeds the area sizes at high load', () => {
    const big = sim({ beans: 2000, load: 100000 });
    for (const id of ALL_LANES) {
      for (const t of instants(big, 30)) {
        const h = at(big, id, t).heap;
        for (const v of [h.edenMb, h.survivorMb, h.oldMb, h.allocatedMb]) { expect(Number.isFinite(v)).toBe(true); expect(v).toBeGreaterThanOrEqual(0); }
        expect(h.edenMb).toBeLessThanOrEqual(HL.edenMb);
        expect(h.survivorMb).toBeLessThanOrEqual(HL.survivorMb);
        expect(h.oldMb).toBeLessThanOrEqual(HL.oldMb * C.OLD_CEILING_FRACTION);
      }
    }
  });

  it('keeps old monotonic', () => {
    for (const id of ALL_LANES) {
      const series = instants(tl).map((t) => at(tl, id, t).heap.oldMb);
      series.slice(1).forEach((v, i) => expect(v).toBeGreaterThanOrEqual(series[i]));
    }
  });

  it('allocates most during the start on the traditional lane, almost nothing on native', () => {
    const start = (id: LaneId) => at(tl, id, laneOf(tl, id).readyMs).heap.allocatedMb;
    expect(start('traditional')).toBeGreaterThan(start('traditional-aot'));
    expect(start('traditional-aot')).toBeGreaterThan(start('quarkus-jvm'));
    expect(start('quarkus-jvm')).toBeGreaterThan(start('native'));
    expect(start('native')).toBeCloseTo(0, 9);
    const img = C.IMAGE_HEAP_BASE_MB + C.IMAGE_HEAP_PER_BEAN_MB * DEFAULT_PARAMS.beans;
    expect(at(tl, 'native', 0).heap.imageHeapMb).toBeCloseTo(img, 9);
    expect(at(tl, 'traditional', 0).heap.imageHeapMb).toBeNull();
  });

  it('gives at least as many young GCs to the lane that allocated an eden more for requests', () => {
    const big = sim({ load: 100000 });
    const startMb = (id: LaneId) => {
      const key = id === 'traditional-aot' && big.params.aotCache !== 'accepted' ? 'traditional' : id;
      return C.START_ALLOC_PER_BEAN_MB[key] * big.params.beans;
    };
    for (const a of ALL_LANES) for (const b of ALL_LANES) {
      const ha = at(big, a, big.runEndMs).heap;
      const hb = at(big, b, big.runEndMs).heap;
      if (ha.allocatedMb - startMb(a) - (hb.allocatedMb - startMb(b)) >= HL.edenMb) expect(ha.youngGcs).toBeGreaterThanOrEqual(hb.youngGcs);
    }
  });
});

describe('memoryAt', () => {
  it('is deterministic', () => {
    const other = sim();
    for (const id of ALL_LANES) for (const t of instants(tl, 10)) expect(at(other, id, t)).toEqual(at(tl, id, t));
  });

  it('is exposed by stateAt in the run phase only', () => {
    const build = stateAt(tl, s, STORY_BUILD_MS / 2);
    for (const id of ALL_LANES) expect(build.lanes[id].memory).toBeNull();
    const story = toStory('run', 30000, tl);
    const run = stateAt(tl, s, story);
    for (const id of ALL_LANES) expect(run.lanes[id].memory).toEqual(at(tl, id, run.simMs));
  });
});

describe('final review fixes', () => {
  it('uses one 48 MB unsegmented code cache without tiered compilation or when stopping at level 1', () => {
    for (const over of [{ tieredCompilation: false }, { tieredStopAtLevel: 1 as const }]) {
      const x = sim({ ...over, beans: 2000, load: 100000 });
      for (const t of instants(x, 10)) {
        const cc = at(x, 'traditional', t).codeCache!;
        expect(cc.segmented).toBe(false);
        expect(cc.reservedMb).toBe(C.CODE_CACHE_UNSEGMENTED_MB);
        const total = cc.usedMb['non-nmethods'] + cc.usedMb.profiled + cc.usedMb['non-profiled'];
        expect(total).toBeLessThanOrEqual(C.CODE_CACHE_UNSEGMENTED_MB);
      }
    }
    const seg = at(tl, 'traditional', tl.runEndMs).codeCache!;
    expect(seg.segmented).toBe(true);
    expect(seg.reservedMb).toBeCloseTo(240, 9);
  });

  it('gives the time between young collections at the current allocation rate', () => {
    expect(at(tl, 'traditional', 0).heap.gcIntervalMs).toBeNull();
    const big = sim({ load: 100000 });
    const fast = at(big, 'quarkus-jvm', big.runEndMs).heap.gcIntervalMs!;
    const slow = at(tl, 'quarkus-jvm', tl.runEndMs).heap.gcIntervalMs!;
    expect(fast).toBeLessThan(slow);
    const rps = Math.min(1000, laneOf(tl, 'quarkus-jvm').samples.at(-1)!.rps);
    expect(slow).toBeCloseTo(HL.edenMb / ((rps * C.ALLOC_PER_REQUEST_KB) / 1024) * 1000, 6);
  });
});

