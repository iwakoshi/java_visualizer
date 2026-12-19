import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS } from '../../src/embed/params';
import { heapLayout } from '../../src/engine/heap';
import type { Params } from '../../src/engine/types';
import { gcThreadCounts, resolveCollector } from '../../src/flags/rules';

const P = (over: Partial<Params> = {}): Params => ({ ...DEFAULT_PARAMS, ...over });

describe('resolveCollector', () => {
  it('default picks G1 on a server-class machine', () => {
    expect(resolveCollector('traditional', P({ cores: 4, ramGb: 2, gc: 'default' }))).toEqual({ collector: 'g1', why: 'server' });
  });
  it('default picks Serial with 1 CPU', () => {
    expect(resolveCollector('traditional', P({ cores: 1 }))).toEqual({ collector: 'serial', why: 'few-cpus' });
  });
  it('default picks Serial with little RAM', () => {
    expect(resolveCollector('quarkus-jvm', P({ cores: 8, ramGb: 1 }))).toEqual({ collector: 'serial', why: 'little-ram' });
  });
  it('an explicit choice wins', () => {
    expect(resolveCollector('traditional', P({ gc: 'parallel' }))).toEqual({ collector: 'parallel', why: 'explicit' });
  });
  it('native is always Serial', () => {
    for (const gc of ['default', 'zgc', 'g1'] as const) {
      expect(resolveCollector('native', P({ gc }))).toEqual({ collector: 'serial', why: 'native' });
    }
  });
  it('a container limit of 1.5 rounds up to 2 active CPUs', () => {
    expect(resolveCollector('traditional', P({ cores: 8, containerCpuLimit: 1.5 }))).toEqual({ collector: 'g1', why: 'server' });
  });
});

describe('gcThreadCounts', () => {
  it('matches the table for G1', () => {
    const rows = [2, 4, 8, 16, 32].map((n) => gcThreadCounts('g1', n));
    expect(rows.map((r) => r.parallel)).toEqual([2, 4, 8, 13, 23]);
    expect(rows.map((r) => r.concurrent)).toEqual([1, 1, 2, 3, 6]);
  });
  it('matches the table for ZGC', () => {
    const rows = [2, 4, 8, 16, 32].map((n) => gcThreadCounts('zgc', n));
    expect(rows.map((r) => r.parallel)).toEqual([2, 3, 5, 10, 20]);
    expect(rows.map((r) => r.concurrent)).toEqual([1, 1, 2, 4, 8]);
  });
  it('Parallel equals the G1 parallel count; Serial has none', () => {
    for (const n of [1, 2, 4, 8, 16, 32]) {
      expect(gcThreadCounts('parallel', n).parallel).toBe(gcThreadCounts('g1', n).parallel);
    }
    expect(gcThreadCounts('serial', 8)).toEqual({ parallel: 0, concurrent: 0 });
  });
});

describe('heapLayout', () => {
  it('2 GB machine: 512 MB heap', () => {
    const h = heapLayout({ ramGb: 2 });
    expect(h.heapMb).toBe(512);
    expect(h.youngMb).toBeCloseTo(512 / 3, 9);
    expect(h.edenMb).toBeCloseTo((512 / 3) * 0.8, 9);
    expect(h.survivorMb).toBeCloseTo((512 / 3) * 0.1, 9);
    expect(h.oldMb).toBeCloseTo((512 * 2) / 3, 9);
    expect(h.regionMb).toBe(1);
  });
  it('16 GB machine: 4 GB heap, 2 MB regions', () => {
    const h = heapLayout({ ramGb: 16 });
    expect(h.heapMb).toBe(4096);
    expect(h.regionMb).toBe(2);
  });
});
