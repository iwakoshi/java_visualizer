import { describe, it, expect } from 'vitest';
import { activeProcessorCount, ciCompilerCount, computeFlags } from '../../src/flags/rules';
import { ALL_LANES } from '../../src/engine/lanes';
import { appliesTo, cliForm, inFocus } from '../../src/ui/panels/FlagsPanel.svelte';
import type { Params } from '../../src/engine/types';

const base: Params = { cores: 4, containerCpuLimit: null, beans: 50, load: 1000, tieredCompilation: true, tieredStopAtLevel: 4, gc: 'default', ramGb: 2, aotCache: 'accepted' };
const get = (p: Params, flag: string) => computeFlags(p).find((f) => f.flag === flag)!;

describe('activeProcessorCount', () => {
  it('applies container limit', () => {
    expect(activeProcessorCount({ cores: 64, containerCpuLimit: 2 })).toBe(2);
    expect(activeProcessorCount({ cores: 4, containerCpuLimit: 0.5 })).toBe(1);
    expect(activeProcessorCount({ cores: 8, containerCpuLimit: null })).toBe(8);
    expect(activeProcessorCount({ cores: 2, containerCpuLimit: 16 })).toBe(2);
  });
});

describe('ciCompilerCount', () => {
  it('total follows log/loglog formula', () => {
    const totals = [1, 2, 4, 8, 16, 64].map((n) => ciCompilerCount(n).total);
    expect(totals).toEqual([2, 2, 3, 4, 12, 18]);
  });
  it('splits C1/C2', () => {
    expect(ciCompilerCount(4)).toEqual({ total: 3, c1: 1, c2: 2 });
  });
});

describe('computeFlags', () => {
  it('derives flags for 4 cores', () => {
    expect(get(base, 'CICompilerCount')).toMatchObject({ value: '3', source: 'derived' });
    expect(get(base, 'ParallelGCThreads').value).toBe('4');
    expect(get(base, 'ConcGCThreads').value).toBe('1');
    expect(get(base, 'java.util.concurrent.ForkJoinPool.common.parallelism').value).toBe('3');
  });
  it('ParallelGCThreads for 16 cpus is 13', () => {
    expect(get({ ...base, cores: 16 }, 'ParallelGCThreads').value).toBe('13');
  });
  it('marks tiered flags explicit only when non-default', () => {
    expect(get(base, 'TieredCompilation').source).toBe('default');
    expect(get(base, 'TieredStopAtLevel').source).toBe('default');
    expect(get({ ...base, tieredCompilation: false }, 'TieredCompilation')).toMatchObject({ value: 'false', source: 'explicit' });
    expect(get({ ...base, tieredStopAtLevel: 1 }, 'TieredStopAtLevel')).toMatchObject({ value: '1', source: 'explicit' });
  });
  it('stop at level 1 makes all compiler threads C1; tiered off makes all C2', () => {
    expect(ciCompilerCount(4, { tieredCompilation: true, tieredStopAtLevel: 1 })).toEqual({ total: 3, c1: 3, c2: 0 });
    expect(ciCompilerCount(4, { tieredCompilation: false, tieredStopAtLevel: 4 })).toEqual({ total: 3, c1: 0, c2: 3 });
  });
  it('every rule has non-empty pt and en', () => {
    for (const p of [base, { ...base, containerCpuLimit: 2 }, { ...base, tieredCompilation: false }]) {
      for (const f of computeFlags(p)) {
        expect(f.rule.pt.length).toBeGreaterThan(0);
        expect(f.rule.en.length).toBeGreaterThan(0);
      }
    }
  });
  it('CICompilerCount rule text matches the C1/C2 split', () => {
    const en = (q: Partial<Params>) => get({ ...base, ...q }, 'CICompilerCount').rule.en;
    expect(en({})).toMatch(/1\/3.*C1.*rest.*C2/);
    expect(en({ tieredStopAtLevel: 1 })).toMatch(/all compiler threads are C1/);
    expect(en({ tieredCompilation: false })).toMatch(/only C2 exists \(no C1\)/);
  });
  it('GC rules mention SerialGC caveat and ActiveProcessorCount mentions override', () => {
    expect(get(base, 'ParallelGCThreads').rule.pt).toMatch(/SerialGC/);
    expect(get(base, 'ConcGCThreads').rule.en).toMatch(/SerialGC/);
    expect(get(base, 'ActiveProcessorCount').rule.en).toMatch(/-XX:ActiveProcessorCount/);
  });
});

describe('AOT cache flags', () => {
  const aotFlags = () => computeFlags(base).filter((x) => x.area === 'aot');
  it('lists AOTCacheOutput and AOTCache as aot flags', () => {
    expect(aotFlags().map((x) => cliForm(x))).toEqual(['-XX:AOTCacheOutput=app.aot', '-XX:AOTCache=app.aot']);
    expect(aotFlags().every((x) => x.source === 'explicit')).toBe(true);
  });
  it('aot flags apply only to traditional-aot', () => {
    for (const l of ALL_LANES) for (const f of aotFlags()) expect(appliesTo(l, f)).toBe(l === 'traditional-aot');
  });
  it('the aot-cache zoom shows only aot flags', () => {
    for (const f of computeFlags(base)) expect(inFocus('aot-cache', f)).toBe(f.area === 'aot');
  });
});
