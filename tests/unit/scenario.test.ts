import { describe, it, expect } from 'vitest';
import { orders } from '../../src/scenarios/orders/scenario';
import { SCENARIOS, DEFAULT_SCENARIO_ID, scenarioFor } from '../../src/scenarios';
import { EVENT_KINDS, type ItemTypes } from '../../src/engine/types';

const sourceOf = (className: string) =>
  orders.sources.find((s) => s.path.endsWith(`/${className}.java`));

describe('orders scenario', () => {
  it('registry exposes orders as default', () => {
    expect(DEFAULT_SCENARIO_ID).toBe('orders');
    expect(SCENARIOS[DEFAULT_SCENARIO_ID]).toBe(orders);
  });

  it('every bytecode line exists in the class source (1-based)', () => {
    for (const m of orders.bytecode) {
      const src = sourceOf(m.className);
      expect(src, m.className).toBeDefined();
      const lines = src!.code.split('\n').length;
      for (const i of m.instructions) {
        expect(i.line).toBeGreaterThanOrEqual(1);
        expect(i.line).toBeLessThanOrEqual(lines);
      }
    }
  });

  it('hot methods appear in bytecode and inlines reference hot methods', () => {
    const ids = new Set(orders.hotMethods.map((h) => h.id));
    for (const h of orders.hotMethods) {
      expect(orders.bytecode.some((b) => b.className === h.className && b.method === h.method), h.id).toBe(true);
      expect(h.id).toBe(`${h.className}.${h.method}`);
      for (const inl of h.inlines ?? []) expect(ids.has(inl), inl).toBe(true);
    }
  });

  it('every EventKind has pt/en captions and an https ref', () => {
    for (const k of EVENT_KINDS) {
      const c = orders.captions[k];
      expect(c?.pt.trim(), k).toBeTruthy();
      expect(c?.en.trim(), k).toBeTruthy();
      expect(orders.refs[k], k).toMatch(/^https:\/\//);
    }
  });

  it('refs follow the JDK 25 model and runtime-only kinds never point at a Quarkus guide', () => {
    for (const k of EVENT_KINDS) {
      const r = orders.refs[k]!;
      expect(r, k).not.toMatch(/javase\/(specs\/jvms\/se)?(1\d|2[0-4])\b|javase\/tutorial/);
    }
    for (const k of ['cl.scan', 'reflection'] as const) expect(orders.refs[k], k).not.toMatch(/quarkus/);
  });

  it('captions never name a framework for the traditional lane', () => {
    for (const k of EVENT_KINDS) {
      const text = `${orders.captions[k]!.pt} ${orders.captions[k]!.en}`;
      expect(text).not.toMatch(/spring|hibernate|guice/i);
    }
  });

  it('every gc.* kind has distinct PT/EN captions and a GC reference', () => {
    const ok = /gctuning|\/jeps\/(439|490|516)$/;
    for (const k of ['gc.young', 'gc.full', 'gc.mixed', 'gc.concurrent'] as const) {
      expect(orders.captions[k]!.pt.length, k).toBeGreaterThan(40);
      expect(orders.captions[k]!.en.length, k).toBeGreaterThan(40);
      expect(orders.captions[k]!.pt, k).not.toBe(orders.captions[k]!.en);
      expect(orders.refs[k], k).toMatch(ok);
    }
    expect(orders.captions['gc.concurrent']!.en).toMatch(/mark/i);
    expect(orders.captions['gc.concurrent']!.en).toMatch(/illustrative/i);
    expect(orders.captions['gc.concurrent']!.pt).toMatch(/ilustrativ/i);
    expect(orders.sourceCaptions!['aot-cache-zgc']!['cl.load']!.en).toMatch(/JEP 516/);
    expect(orders.sourceCaptions!['aot-cache-zgc']!['cl.load']!.pt).toMatch(/JEP 516/);
  });

  it('the aot.rejected caption speaks of an incompatible collector, not only ZGC', () => {
    const { pt, en } = orders.captions['aot.rejected']!;
    expect(en).toMatch(/collector/i);
    expect(en).toMatch(/training/i);
    expect(pt).toMatch(/coletor/i);
    expect(pt).toMatch(/treino/i);
    expect(en).not.toMatch(/\(ZGC\)/);
  });

  it('has a generating AP round and a final empty round', () => {
    expect(orders.apRounds.length).toBeGreaterThanOrEqual(2);
    expect(orders.apRounds[0].generated.length).toBeGreaterThan(0);
    expect(orders.apRounds[orders.apRounds.length - 1].generated).toHaveLength(0);
  });

  it('class list covers all three loaders', () => {
    const loaders = new Set(orders.classes.map((c) => c.loader));
    expect(loaders).toEqual(new Set(['bootstrap', 'platform', 'app']));
  });

  it('GiftItem exists only in the app with 3 item types', () => {
    const names = (n: ItemTypes) => scenarioFor('orders', n).classes.map((c) => c.name);
    const gift = 'com.example.orders.GiftItem';
    expect(names(1)).not.toContain(gift);
    expect(names(2)).not.toContain(gift);
    expect(names(3)).toEqual([...names(2), gift]);
    expect(scenarioFor('orders', 2)).toBe(orders);
    expect(scenarioFor('orders', 3)).toBe(scenarioFor('orders', 3));
    expect(scenarioFor('nope', 2)).toBe(orders);
  });

  it('GiftItem has its source and a bytecode whose lines exist in it', () => {
    const s = scenarioFor('orders', 3);
    const src = s.sources.find((f) => f.path.endsWith('/GiftItem.java'))!;
    const price = s.bytecode.find((b) => b.className === 'GiftItem' && b.method === 'price')!;
    expect(src.code).toContain('extends Item');
    for (const i of price.instructions) expect(i.line).toBeLessThanOrEqual(src.code.split('\n').length);
  });
});
