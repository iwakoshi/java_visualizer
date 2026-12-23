import { describe, it, expect } from 'vitest';
import { activeProcessorCount, ciCompilerCount, computeFlags } from '../../src/flags/rules';
import { DEFAULT_PARAMS } from '../../src/embed/params';
import { ALL_LANES } from '../../src/engine/lanes';
import { appliesTo, cliForm, inFocus } from '../../src/ui/panels/FlagsPanel.svelte';
import type { Params } from '../../src/engine/types';

const base: Params = { cores: 4, containerCpuLimit: null, beans: 50, load: 1000, tieredCompilation: true, tieredStopAtLevel: 4, itemTypes: 2, inlining: true, gc: 'default', ramGb: 2, aotCache: 'accepted', threads: 'platform', ioMs: 0 };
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

describe('GC flags', () => {
  const has = (p: Params, flag: string) => computeFlags(p).some((f) => f.flag === flag);
  it('default resolves to G1 as a derived flag', () => {
    expect(get(base, 'UseG1GC')).toMatchObject({ value: 'true', source: 'derived', area: 'gc' });
    expect(get(base, 'UseG1GC').rule.en).toMatch(/≥ 2 and.*≥ 1792 MB.*Serial/s);
    expect(get(base, 'UseG1GC').rule.pt).toMatch(/1792/);
  });
  it('explicit collector is an explicit flag; few CPUs falls back to Serial', () => {
    expect(get({ ...base, gc: 'zgc' }, 'UseZGC')).toMatchObject({ value: 'true', source: 'explicit', area: 'gc' });
    expect(has({ ...base, gc: 'zgc' }, 'UseG1GC')).toBe(false);
    const s = get({ ...base, cores: 1 }, 'UseSerialGC');
    expect(s).toMatchObject({ value: 'true', source: 'derived' });
    expect(s.rule.en).toMatch(/CPU/);
    expect(get({ ...base, gc: 'parallel' }, 'UseParallelGC').source).toBe('explicit');
  });
  it('MaxHeapSize follows MaxRAMPercentage', () => {
    expect(get(base, 'MaxHeapSize')).toMatchObject({ value: '512m', area: 'gc' });
    expect(get({ ...base, ramGb: 4 }, 'MaxHeapSize').value).toBe('1g');
    expect(get(base, 'MaxHeapSize').rule.en).toMatch(/MaxRAMPercentage = 25/);
  });
  it('GC thread flags follow the resolved collector, once', () => {
    const z = { ...base, gc: 'zgc' as const, cores: 16 };
    expect(get(z, 'ParallelGCThreads').value).toBe('10');
    expect(get(z, 'ConcGCThreads').value).toBe('4');
    expect(computeFlags(z).filter((f) => f.flag === 'ParallelGCThreads')).toHaveLength(1);
    const s = { ...base, gc: 'serial' as const };
    expect(get(s, 'ParallelGCThreads').value).toBe('0');
    expect(get(s, 'ConcGCThreads').value).toBe('0');
    expect(get(s, 'ParallelGCThreads').rule.en).toMatch(/single thread/);
    expect(get({ ...base, gc: 'parallel' }, 'ConcGCThreads').value).toBe('0');
  });
  it('GC thread rules drop the "HotSpot would pick Serial" caveat when the collector was chosen explicitly', () => {
    for (const gc of ['parallel', 'g1', 'zgc'] as const) {
      for (const flag of ['ParallelGCThreads', 'ConcGCThreads']) {
        const r = get({ ...base, gc }, flag).rule;
        expect(`${r.pt} ${r.en}`, `${gc} ${flag}`).not.toMatch(/1792/);
      }
    }
    // the default G1 keeps it: the JVM chose G1 because the machine passed those thresholds
    expect(get(base, 'ParallelGCThreads').rule.en).toMatch(/1792/);
    expect(get(base, 'ConcGCThreads').rule.pt).toMatch(/1792/);
  });
  it('the ZGC flag cites JEP 490 (JDK 24 removed non-generational ZGC), PT and EN', () => {
    const r = get({ ...base, gc: 'zgc' }, 'UseZGC').rule;
    expect(r.pt).toMatch(/JEP 490/);
    expect(r.en).toMatch(/JEP 490/);
    expect(get({ ...base, gc: 'g1' }, 'UseG1GC').rule.en).not.toMatch(/JEP 490/);
  });
  it('G1 flags only with G1', () => {
    expect(get(base, 'G1HeapRegionSize').value).toBe('1m');
    expect(get(base, 'MaxGCPauseMillis').value).toBe('200');
    for (const gc of ['serial', 'parallel', 'zgc'] as const) {
      expect(has({ ...base, gc }, 'G1HeapRegionSize')).toBe(false);
      expect(has({ ...base, gc }, 'MaxGCPauseMillis')).toBe(false);
    }
  });
  it('memory zoom shows exactly the gc flags', () => {
    for (const f of computeFlags(base)) expect(inFocus('memory', f)).toBe(f.area === 'gc');
  });
});

describe('thread and safepoint flags', () => {
  const flag = (over: Partial<Params>, name: string) => computeFlags({ ...DEFAULT_PARAMS, ...over }).find((f) => f.flag === name);
  it('virtual threads show the scheduler properties, platform threads the server pool', () => {
    expect(flag({ threads: 'virtual' }, 'jdk.virtualThreadScheduler.parallelism')?.value).toBe('4');
    expect(flag({ threads: 'virtual' }, 'jdk.virtualThreadScheduler.maxPoolSize')?.value).toBe('256');
    expect(flag({ threads: 'virtual' }, 'server.tomcat.threads.max')).toBeUndefined();
    expect(flag({}, 'server.tomcat.threads.max')?.value).toBe('200');
    expect(flag({}, 'jdk.virtualThreadScheduler.parallelism')).toBeUndefined();
  });
  it('loop safepoint flags follow the collector', () => {
    for (const gc of ['g1', 'zgc'] as const) {
      expect(flag({ gc }, 'UseCountedLoopSafepoints')?.value).toBe('true');
      expect(flag({ gc }, 'LoopStripMiningIter')?.value).toBe('1000');
    }
    for (const gc of ['serial', 'parallel'] as const) {
      expect(flag({ gc }, 'UseCountedLoopSafepoints')?.value).toBe('false');
      expect(flag({ gc }, 'LoopStripMiningIter')?.value).toBe('0');
    }
  });
  it('the cpu zoom includes the loop safepoint flags; they do not apply to native', () => {
    const f = flag({}, 'LoopStripMiningIter')!;
    expect(inFocus('cpu', f)).toBe(true);
    expect(appliesTo('native', f)).toBe(false);
  });
});

describe('JIT details flags', () => {
  it('Inline is explicit only when turned off; TypeProfileWidth is the default 2', () => {
    const of = (p: Partial<Params>, flag: string) => computeFlags({ ...DEFAULT_PARAMS, ...p }).find((f) => f.flag === flag);
    expect(of({}, 'Inline')).toMatchObject({ value: 'true', source: 'default', area: 'jit' });
    expect(of({ inlining: false }, 'Inline')).toMatchObject({ value: 'false', source: 'explicit' });
    expect(of({}, 'TypeProfileWidth')).toMatchObject({ value: '2', source: 'default', area: 'jit' });
  });
});
