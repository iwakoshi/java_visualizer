import { describe, it, expect } from 'vitest';
import { DEFAULT_INPUT, planConfig, type ConfigInput, type ConfigPlan, type ConfigRefusal, type WarningId } from '../../src/config/model';
import { configSweep } from './helpers/configSweep';

const plan = (over: Partial<ConfigInput> = {}) => planConfig({ ...DEFAULT_INPUT, ...over });
const ok = (over: Partial<ConfigInput> = {}): ConfigPlan => {
  const r = plan(over);
  if (!r.ok) throw new Error(`refused: ${r.reason}`);
  return r;
};
const refused = (over: Partial<ConfigInput>): ConfigRefusal => {
  const r = plan(over);
  if (r.ok) throw new Error('not refused');
  return r;
};
const sizes = (over: Partial<ConfigInput> = {}) => {
  const r = ok(over);
  return [r.heapMb, r.reserveMb, r.limitMb];
};
const ids = (over: Partial<ConfigInput> = {}) => ok(over).warnings.map((w) => w.id);

describe('memory', () => {
  it('matches the examples of the spec', () => {
    expect(sizes()).toEqual([1536, 512, 2048]);
    expect(sizes({ memMb: 512 })).toEqual([256, 256, 512]);
    expect(sizes({ liveMb: 200, offHeapMb: 220 })).toEqual([608, 264, 896]);
  });
  it('sizes a native app in little memory', () => {
    const r = ok({ app: 'native', memMb: 128 });
    expect([r.heapMb, r.reserveMb, r.limitMb]).toEqual([64, 64, 128]);
    expect(r.options).toEqual(['-Xmx64m', '-XX:+ExitOnOutOfMemoryError']);
    expect(r.collector).toBe('serial');
  });
  it('wants the live heap times a factor of the priority', () => {
    const heap = (priority: ConfigInput['priority']) => ok({ memMb: 8192, liveMb: 200, priority }).heapMb;
    expect([heap('throughput'), heap('latency'), heap('balanced'), heap('footprint')]).toEqual([800, 800, 608, 400]);
  });
  it('does not round a measurement up by a float error', () => {
    for (const [offHeapMb, reserve] of [[115, 138], [220, 264], [1000, 1200]])
      expect(ok({ offHeapMb }).reserveMb).toBe(reserve);
    for (const [offHeapMb, reserve] of [[55, 66], [65, 78], [100, 120]])
      expect(ok({ app: 'native', offHeapMb }).reserveMb).toBe(reserve);
  });
  it('names where each value came from', () => {
    expect(ok().origins).toEqual({ heap: 'ours', reserve: 'ours', limit: 'ours', collector: 'guide' });
    expect(ok({ liveMb: 200 }).origins).toEqual({ heap: 'measured', reserve: 'ours', limit: 'ours', collector: 'guide' });
    expect(ok({ offHeapMb: 220 }).origins).toEqual({ heap: 'ours', reserve: 'measured', limit: 'ours', collector: 'guide' });
  });
  it('calls the limit measured only when the heap and the reserve both are', () => {
    const limit = (over: Partial<ConfigInput>) => ok(over).origins.limit;
    expect(limit({ liveMb: 200, offHeapMb: 220 })).toBe('measured');
    expect(limit({ liveMb: 200 })).toBe('ours');
    // the floor replaced the measured reserve
    expect(limit({ liveMb: 200, offHeapMb: 1 })).toBe('ours');
    // the heap was cut to what fits
    expect(limit({ liveMb: 600, offHeapMb: 220 })).toBe('ours');
  });
  it('does not credit the measurement for a heap that is only what fits', () => {
    const short = ok({ memMb: 1024, liveMb: 600 });
    expect([short.heapMb, short.limitMb]).toEqual([768, 1024]);
    expect(short.origins).toMatchObject({ heap: 'ours', limit: 'ours' });
    // wanted 1536 is exactly what fits
    expect(ok({ liveMb: 512 }).heapMb).toBe(1536);
    expect(ok({ liveMb: 512 }).origins.heap).toBe('measured');
    expect(ok({ liveMb: 513 }).origins.heap).toBe('ours');
  });
});

describe('floor of a measured reserve', () => {
  const at = (app: ConfigInput['app'], offHeapMb: number) => {
    const r = ok({ app, offHeapMb });
    return [r.reserveMb, r.origins.reserve, r.warnings.find((w) => w.id === 'reserve-floor')];
  };
  it('is 128 on the JVM', () => {
    expect(at('jvm', 106)).toEqual([128, 'measured', undefined]);
    expect(at('jvm', 105)).toEqual([128, 'ours', { id: 'reserve-floor', mb: 128 }]);
  });
  it('is 64 on native', () => {
    expect(at('native', 53)).toEqual([64, 'measured', undefined]);
    expect(at('native', 52)).toEqual([64, 'ours', { id: 'reserve-floor', mb: 64 }]);
  });
  it('counts in the heap that fits and in the limit', () => {
    expect(sizes({ offHeapMb: 1 })).toEqual([1920, 128, 2048]);
    expect(sizes({ liveMb: 200, offHeapMb: 1 })).toEqual([608, 128, 768]);
  });
  it('counts in the memory asked for', () => {
    expect(plan({ memMb: 512, liveMb: 400, offHeapMb: 1 })).toEqual({ ok: false, reason: 'live-too-big', minMemMb: 768 });
    expect(ok({ memMb: 1024, liveMb: 600, offHeapMb: 1 }).warnings).toContainEqual({ id: 'memory-short', mb: 1984 });
  });
});

describe('collector', () => {
  const pick = (over: Partial<ConfigInput>) => {
    const r = ok(over);
    return [r.collector, r.collectorWhy, r.origins.collector];
  };
  it('native is Serial', () => {
    expect(pick({ app: 'native', priority: 'throughput' })).toEqual(['serial', 'native', 'guide']);
  });
  it('one CPU is Serial for every priority', () => {
    for (const priority of ['balanced', 'throughput', 'footprint'] as const)
      expect(pick({ cpu: 1, memMb: 8192, priority })).toEqual(['serial', 'one-cpu', 'guide']);
    // the guide points to Serial on one processor only without pause goals
    for (const over of [{ cpu: 1 }, { cpu: 0.5 }, { cpu: 1, limitCpu: false }])
      expect(pick({ ...over, memMb: 8192, priority: 'latency' })).toEqual(['serial', 'latency-one-cpu', 'ours']);
    expect(pick({ app: 'native', cpu: 1, priority: 'latency' })).toEqual(['serial', 'native', 'guide']);
  });
  it('little memory is Serial', () => {
    expect(pick({ priority: 'footprint' })).toEqual(['serial', 'footprint', 'ours']);
  });
  it('throughput is Parallel', () => {
    expect(pick({ priority: 'throughput' })).toEqual(['parallel', 'throughput', 'guide']);
  });
  it('latency with a heap from 2048 is ZGC', () => {
    expect(ok({ priority: 'latency', memMb: 4096 }).heapMb).toBe(3072);
    expect(pick({ priority: 'latency', memMb: 4096 })).toEqual(['zgc', 'latency-zgc', 'guide']);
    expect(ok({ priority: 'latency', memMb: 8192, liveMb: 512 }).heapMb).toBe(2048);
    expect(pick({ priority: 'latency', memMb: 8192, liveMb: 512 })).toEqual(['zgc', 'latency-zgc', 'guide']);
  });
  it('latency with a smaller heap is G1', () => {
    expect(pick({ priority: 'latency', memMb: 2048 })).toEqual(['g1', 'latency-g1', 'ours']);
    expect(pick({ priority: 'latency', memMb: 8192, liveMb: 508 })).toEqual(['g1', 'latency-g1', 'ours']);
  });
  it('balanced is G1', () => {
    expect(pick({})).toEqual(['g1', 'balanced', 'guide']);
  });
});

describe('options', () => {
  it('sets heap, collector and exit on out of memory', () => {
    expect(ok().options).toEqual(['-Xmx1536m', '-XX:+UseG1GC', '-XX:+ExitOnOutOfMemoryError']);
  });
  it('names each collector flag', () => {
    expect(ok({ cpu: 1 }).options[1]).toBe('-XX:+UseSerialGC');
    expect(ok({ priority: 'throughput' }).options[1]).toBe('-XX:+UseParallelGC');
    expect(ok({ priority: 'latency', memMb: 4096 }).options[1]).toBe('-XX:+UseZGC');
  });
  it('sets the processor count only without a CPU limit', () => {
    const r = ok({ limitCpu: false, cpu: 2.5 });
    expect(r.cpus).toBe(3);
    expect(r.options.at(-1)).toBe('-XX:ActiveProcessorCount=3');
    expect(ok({ cpu: 2.5 }).options.join()).not.toContain('ActiveProcessorCount');
    expect(ok({ app: 'native', limitCpu: false }).options).toEqual(['-Xmx1632m', '-XX:+ExitOnOutOfMemoryError']);
  });
  it('counts at least one CPU', () => {
    expect(ok({ cpu: 0.25 }).cpus).toBe(1);
    expect(ok({ cpu: 0.25, limitCpu: false }).options.at(-1)).toBe('-XX:ActiveProcessorCount=1');
  });
});

describe('warnings', () => {
  const cases: [WarningId, Partial<ConfigInput>, Partial<ConfigInput>][] = [
    ['memory-short', { liveMb: 600 }, { liveMb: 200 }],
    ['live-tight', { memMb: 512, liveMb: 200 }, { liveMb: 200 }],
    ['one-cpu', { cpu: 1 }, { cpu: 2 }],
    ['one-cpu-latency', { cpu: 1, priority: 'latency' }, { cpu: 2, priority: 'latency' }],
    ['cpu-throttled', { cpu: 0.5 }, { cpu: 0.5, limitCpu: false }],
    ['serial-big-heap', { cpu: 1, memMb: 8192 }, { cpu: 1, memMb: 4096 }],
    ['zgc-memory', { priority: 'latency', memMb: 4096 }, { priority: 'latency' }],
    ['collector-set', {}, { app: 'native' }],
    ['no-measurements', { liveMb: 200 }, { liveMb: 200, offHeapMb: 220 }],
    ['waits', { waits: true }, {}],
  ];
  it.each(cases)('%s appears only when it applies', (id, on, off) => {
    expect(ids(on)).toContain(id);
    expect(ids(off)).not.toContain(id);
  });
  it('does not call a heap of exactly 1.5 times the live one tight', () => {
    expect(ok({ memMb: 1024, liveMb: 512 }).heapMb).toBe(768);
    expect(ids({ memMb: 1024, liveMb: 512 })).not.toContain('live-tight');
  });
  it('starts calling a Serial heap big above 4096', () => {
    expect(ok({ cpu: 1, memMb: 5462 }).heapMb).toBe(4096);
    expect(ids({ cpu: 1, memMb: 5462 })).not.toContain('serial-big-heap');
    expect(ok({ cpu: 1, memMb: 5483 }).heapMb).toBe(4112);
    expect(ids({ cpu: 1, memMb: 5483 })).toContain('serial-big-heap');
  });
  it('does not call a limit of one whole CPU throttling', () => {
    expect(ids({ cpu: 1 })).not.toContain('cpu-throttled');
  });
  it('splits the one-CPU warning by priority', () => {
    expect(ids({ cpu: 1, priority: 'latency' })).not.toContain('one-cpu');
    expect(ids({ cpu: 1 })).not.toContain('one-cpu-latency');
  });
  it('speaks of one CPU only when something limits the app to it', () => {
    const latency = { cpu: 1, priority: 'latency' } as const;
    expect(ids({ cpu: 1, limitCpu: false })).not.toContain('one-cpu');
    expect(ids({ app: 'native', cpu: 1 })).toContain('one-cpu');
    expect(ids({ app: 'native', cpu: 1, limitCpu: false })).not.toContain('one-cpu');
    // on the JVM ActiveProcessorCount=1 still means Serial
    expect(ids({ ...latency, limitCpu: false })).toContain('one-cpu-latency');
    expect(ids({ ...latency, app: 'native' })).toContain('one-cpu-latency');
    expect(ids({ ...latency, app: 'native', limitCpu: false })).not.toContain('one-cpu-latency');
  });
  it('flags missing measurements when either one is missing', () => {
    expect(ids({ offHeapMb: 220 })).toContain('no-measurements');
  });
  it('says how much memory is missing', () => {
    const r = ok({ liveMb: 600, offHeapMb: 220 });
    expect(r.heapMb).toBe(1776);
    expect(r.limitMb).toBe(2048);
    expect(r.warnings).toContainEqual({ id: 'memory-short', mb: 2112 });
  });
  it('comes in a fixed order', () => {
    expect(ids({ cpu: 0.5, memMb: 8192, liveMb: 3000, waits: true })).toEqual(
      ['memory-short', 'one-cpu', 'cpu-throttled', 'serial-big-heap', 'collector-set', 'no-measurements', 'waits']);
    expect(ids({ cpu: 1, memMb: 512, liveMb: 300, offHeapMb: 1 })).toEqual(
      ['memory-short', 'live-tight', 'reserve-floor', 'one-cpu', 'collector-set']);
  });
});

describe('refusals', () => {
  it('refuses a live heap that does not fit', () => {
    expect(plan({ memMb: 512, liveMb: 300 })).toEqual({ ok: false, reason: 'live-too-big', minMemMb: 768 });
    expect(refused({ memMb: 512, liveMb: 256 }).reason).toBe('live-too-big');
  });
  it('refuses when no heap is left', () => {
    expect(plan({ memMb: 512, offHeapMb: 500 })).toEqual({ ok: false, reason: 'no-heap', minMemMb: 704 });
  });
  it('plans a heap of 64 and refuses one of 48', () => {
    expect(ok({ memMb: 512, offHeapMb: 373 }).heapMb).toBe(64);
    expect(plan({ memMb: 512, offHeapMb: 380 })).toEqual({ ok: false, reason: 'no-heap', minMemMb: 576 });
  });
});

describe('sweep', () => {
  it('always yields a plan that fits, or a minimum memory that works', () => {
    let planned = 0;
    let refusals = 0;
    const bad: string[] = [];
    for (const input of configSweep()) {
      const r = planConfig(input);
      if (r.ok) {
        planned++;
        const fits = r.heapMb + r.reserveMb <= r.limitMb && r.limitMb <= input.memMb
          && r.heapMb % 16 === 0 && r.heapMb >= 64 && r.heapMb > (input.liveMb ?? 0)
          && [r.heapMb, r.reserveMb, r.limitMb, r.cpus].every(Number.isInteger);
        if (!fits) bad.push(JSON.stringify({ input, r }));
      } else {
        refusals++;
        if (!planConfig({ ...input, memMb: r.minMemMb }).ok) bad.push(JSON.stringify({ input, r }));
      }
    }
    expect(bad).toEqual([]);
    expect(planned).toBeGreaterThan(0);
    expect(refusals).toBeGreaterThan(0);
  });
});
