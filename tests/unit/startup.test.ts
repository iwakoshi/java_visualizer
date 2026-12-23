import { describe, expect, it } from 'vitest';
import { buildLane } from '../../src/engine/startup';
import { SCENARIOS } from '../../src/scenarios';
import type { LaneId, Params } from '../../src/engine/types';

const s = SCENARIOS.orders;
const base: Params = { cores: 4, containerCpuLimit: null, beans: 50, load: 1000, tieredCompilation: true, tieredStopAtLevel: 4, itemTypes: 2, inlining: true, gc: 'default', ramGb: 2, aotCache: 'accepted', threads: 'platform', ioMs: 0 };
const lane = (l: LaneId, p: Partial<Params> = {}) => buildLane(l, s, { ...base, ...p });

describe('buildLane', () => {
  it('orders buildEndMs: traditional < quarkus-jvm < native', () => {
    expect(lane('traditional').buildEndMs).toBeLessThan(lane('quarkus-jvm').buildEndMs);
    expect(lane('quarkus-jvm').buildEndMs).toBeLessThan(lane('native').buildEndMs);
  });
  it('orders readyMs: native < quarkus-jvm < traditional', () => {
    expect(lane('native').readyMs).toBeLessThan(lane('quarkus-jvm').readyMs);
    expect(lane('quarkus-jvm').readyMs).toBeLessThan(lane('traditional').readyMs);
  });
  it('scales with beans as the model predicts', () => {
    const t0 = lane('traditional'), t1 = lane('traditional', { beans: 500 });
    const q0 = lane('quarkus-jvm'), q1 = lane('quarkus-jvm', { beans: 500 });
    expect(t1.readyMs).toBeGreaterThan(t0.readyMs);
    expect(q1.buildEndMs).toBeGreaterThan(q0.buildEndMs);
    expect(q1.readyMs - q0.readyMs).toBeLessThan(0.1 * (t1.readyMs - t0.readyMs));
  });
  it('native has no cl.load event nor cl.scan segment', () => {
    const n = lane('native');
    expect(n.events.some((e) => e.kind === 'cl.load')).toBe(false);
    expect([...n.buildSegments, ...n.runSegments].some((x) => x.kind === 'cl.scan')).toBe(false);
  });
  it('native starts with native.boot, never jvm.boot; JVM lanes start with jvm.boot', () => {
    const kinds = (l: LaneId) => [...lane(l).runSegments.map((x) => x.kind), ...lane(l).events.map((e) => e.kind)];
    expect(lane('native').runSegments[0].kind).toBe('native.boot');
    expect(kinds('native')).not.toContain('jvm.boot');
    expect(lane('traditional').runSegments[0].kind).toBe('jvm.boot');
    expect(lane('quarkus-jvm').runSegments[0].kind).toBe('jvm.boot');
  });
  it('JVM lanes emit one cl.load per class inside the run range', () => {
    for (const l of ['traditional', 'quarkus-jvm'] as const) {
      const r = lane(l);
      const loads = r.events.filter((e) => e.kind === 'cl.load');
      expect(loads).toHaveLength(s.classes.length);
      expect(loads.every((e) => e.phase === 'run' && e.t >= 0 && e.t <= r.readyMs)).toBe(true);
    }
  });
  it('segments are contiguous and start at 0 in each phase', () => {
    for (const l of ['traditional', 'quarkus-jvm', 'native'] as const) {
      const r = lane(l);
      for (const segs of [r.buildSegments, r.runSegments]) {
        expect(segs[0].start).toBe(0);
        for (let i = 0; i < segs.length - 1; i++) expect(segs[i].end).toBe(segs[i + 1].start);
      }
      expect(r.buildSegments.at(-1)!.end).toBe(r.buildEndMs);
      expect(r.runSegments.at(-1)!.end).toBe(r.readyMs);
    }
  });
  it('emits ready as a zero-length event at readyMs', () => {
    const r = lane('native');
    const ready = r.events.find((e) => e.kind === 'ready')!;
    expect(ready.t).toBe(r.readyMs);
    expect(ready.block).toBe('native-image');
    expect(lane('traditional').events.find((e) => e.kind === 'ready')!.block).toBe('engine');
  });
  it('cores:1 makes traditional startup slower than cores:4', () => {
    expect(lane('traditional', { cores: 1 }).readyMs).toBeGreaterThan(lane('traditional').readyMs);
  });
  it('is deterministic', () => {
    expect(lane('traditional')).toEqual(lane('traditional'));
  });
});

const BEANS = [1, 50, 500, 2000];
describe('buildLane traditional-aot', () => {
  it('orders buildEndMs: traditional < traditional-aot < native, at every beans value', () => {
    for (const beans of BEANS) {
      expect(lane('traditional', { beans }).buildEndMs).toBeLessThan(lane('traditional-aot', { beans }).buildEndMs);
      expect(lane('traditional-aot', { beans }).buildEndMs).toBeLessThan(lane('native', { beans }).buildEndMs);
    }
  });
  it('orders readyMs with the cache accepted: quarkus-jvm < traditional-aot < traditional', () => {
    for (const beans of BEANS) {
      expect(lane('quarkus-jvm', { beans }).readyMs).toBeLessThan(lane('traditional-aot', { beans }).readyMs);
      expect(lane('traditional-aot', { beans }).readyMs).toBeLessThan(lane('traditional', { beans }).readyMs);
    }
  });
  it('keeps di.wire and jvm.boot unchanged and shrinks scan and reflection', () => {
    const dur = (l: LaneId, k: string) => { const x = lane(l).runSegments.find((seg) => seg.kind === k)!; return x.end - x.start; };
    expect(dur('traditional-aot', 'di.wire')).toBeCloseTo(dur('traditional', 'di.wire'));
    expect(dur('traditional-aot', 'jvm.boot')).toBeCloseTo(dur('traditional', 'jvm.boot'));
    expect(dur('traditional-aot', 'cl.scan')).toBeLessThan(dur('traditional', 'cl.scan'));
    expect(dur('traditional-aot', 'reflection')).toBeLessThan(dur('traditional', 'reflection'));
  });
  it('adds training and creation to the build, never augmentation', () => {
    const kinds = lane('traditional-aot').buildSegments.map((x) => x.kind);
    expect(kinds.slice(-2)).toEqual(['aot.train', 'aot.create']);
    expect(kinds).not.toContain('augment.generate');
  });
  it('loads every class from the cache inside jvm.boot', () => {
    const r = lane('traditional-aot');
    const boot = r.runSegments.find((x) => x.kind === 'jvm.boot')!;
    const loads = r.events.filter((e) => e.kind === 'cl.load');
    expect(loads).toHaveLength(s.classes.length);
    for (const e of loads) { expect(e.data.source).toBe('aot-cache'); expect(e.t).toBeLessThanOrEqual(boot.end); }
  });
  it('with the cache rejected: same build as accepted, same run as traditional, one aot.rejected at t=0', () => {
    const acc = lane('traditional-aot'), rej = lane('traditional-aot', { aotCache: 'rejected' }), tr = lane('traditional');
    expect(rej.buildEndMs).toBe(acc.buildEndMs);
    expect(rej.readyMs).toBe(tr.readyMs);
    expect(rej.events.filter((e) => e.kind === 'aot.rejected').map((e) => e.t)).toEqual([0]);
    expect(rej.events.filter((e) => e.kind === 'aot.rejected')[0].data.reason).toBe('gc');
    expect(rej.events.some((e) => e.kind === 'cl.load' && e.data.source === 'aot-cache')).toBe(false);
  });
  it('rejected records which collector trained the cache and which one runs', () => {
    const z = lane('traditional-aot', { aotCache: 'rejected', gc: 'zgc' }).events.find((e) => e.kind === 'aot.rejected')!;
    expect(z.data).toMatchObject({ reason: 'gc', trainedWith: 'g1', runWith: 'zgc' });
    const g = lane('traditional-aot', { aotCache: 'rejected', gc: 'g1' }).events.find((e) => e.kind === 'aot.rejected')!;
    expect(g.data).toMatchObject({ reason: 'gc', trainedWith: 'zgc', runWith: 'g1' });
  });
  it('accepted with ZGC: classes from the cache but source aot-cache-zgc, same readyMs as G1', () => {
    const z = lane('traditional-aot', { gc: 'zgc' }), g = lane('traditional-aot', { gc: 'g1' });
    const loads = z.events.filter((e) => e.kind === 'cl.load');
    expect(loads).toHaveLength(s.classes.length);
    for (const e of loads) expect(e.data.source).toBe('aot-cache-zgc');
    expect(z.readyMs).toBe(g.readyMs);
  });
  it('aotCache does not change any other lane', () => {
    for (const l of ['traditional', 'quarkus-jvm', 'native'] as const) {
      expect(lane(l, { aotCache: 'rejected' })).toEqual(lane(l));
    }
  });
});
