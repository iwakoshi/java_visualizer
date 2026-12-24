import { describe, it, expect, vi } from 'vitest';
import { parseConfig, toQuery, queryFromAttributes, startHeightReporter, DEFAULT_PARAMS, CONFIG_KEYS } from '../../src/embed/params';
import { startHeightReporter as reporter } from '../../src/embed/resize';

const known = ['orders'];
const parse = (s: string) => parseConfig(new URLSearchParams(s), known);

describe('parseConfig', () => {
  it('defaults', () => {
    const c = parse('');
    expect(c).toMatchObject({ scenario: 'orders', mode: 'compare', lane: 'quarkus-jvm', zoom: null, t: 0,
      autoplay: false, speed: 1, lang: null, params: DEFAULT_PARAMS });
    expect(c.lanes).toEqual(['traditional', 'quarkus-jvm', 'native']);
  });
  it('round-trips', () => {
    const q = 'mode=map&lane=native&zoom=engine&t=12&lang=en&cores=8';
    const c = parse(q);
    expect(c.t).toBe(12000);
    expect(new URLSearchParams(toQuery(c))).toEqual(new URLSearchParams(q));
    expect(toQuery(c).startsWith('?')).toBe(false);
    expect(toQuery(parse(''))).toBe('');
  });
  it('accepts zoom=jit as an alias of the engine block (spec §8 example)', () => {
    expect(parse('zoom=jit').zoom).toBe('engine');
    expect(toQuery(parse('zoom=jit'))).toBe('zoom=engine');
  });
  it('accepts zoom=aot-cache', () => {
    expect(parse('zoom=aot-cache').zoom).toBe('aot-cache');
    expect(toQuery(parse('zoom=aot-cache'))).toBe('zoom=aot-cache');
  });
  it('falls back on invalid values', () => {
    const c = parse('zoom=foo&t=-5&lanes=&lang=fr&cores=abc&speed=3&scenario=nope&stopAt=2');
    expect(c.zoom).toBeNull();
    expect(c.t).toBe(0);
    expect(c.lanes).toEqual(['traditional', 'quarkus-jvm', 'native']);
    expect(c.lang).toBeNull();
    expect(c.params.cores).toBe(4);
    expect(c.speed).toBe(1);
    expect(c.scenario).toBe('orders');
    expect(c.params.tieredStopAtLevel).toBe(4);
  });
  it('clamps and normalizes', () => {
    expect(parse('cores=999').params.cores).toBe(256);
    expect(parse('cpuLimit=0').params.containerCpuLimit).toBeNull();
    expect(parse('cpuLimit=-1').params.containerCpuLimit).toBeNull();
    expect(parse('cpuLimit=x').params.containerCpuLimit).toBeNull();
    expect(parse('cpuLimit=0.5').params.containerCpuLimit).toBe(0.5);
    expect(parse('lanes=native,native,foo').lanes).toEqual(['native']);
    expect(parse('lanes=native,traditional').lanes).toEqual(['traditional', 'native']);
    expect(parse('t=99999999').t).toBeLessThan(1e9);
    expect(parse('tiered=0&stopAt=1&autoplay=1&speed=4').params).toMatchObject({ tieredCompilation: false, tieredStopAtLevel: 1 });
  });
});

describe('startHeightReporter', () => {
  it('posts height and disconnects', () => {
    let cb: () => void = () => {};
    const disconnect = vi.fn();
    (globalThis as any).ResizeObserver = class { constructor(f: () => void) { cb = f; } observe() {} disconnect = disconnect; };
    const el = document.createElement('div');
    Object.defineProperty(el, 'scrollHeight', { value: 321 });
    const target = { postMessage: vi.fn() } as unknown as Window;
    const stop = startHeightReporter(el, target);
    cb();
    expect(target.postMessage).toHaveBeenLastCalledWith({ type: 'jvm-visualizer:height', height: 321 }, '*');
    stop();
    expect(disconnect).toHaveBeenCalled();
    expect(reporter).toBe(startHeightReporter);
  });
  it('defaults to the three v1 lanes when lanes= is absent', () => {
    expect(parseConfig(new URLSearchParams(''), ['orders']).lanes).toEqual(['traditional', 'quarkus-jvm', 'native']);
  });
  it('accepts traditional-aot in lanes= and lane=, in canonical order', () => {
    const c = parseConfig(new URLSearchParams('lanes=native,traditional-aot&lane=traditional-aot'), ['orders']);
    expect(c.lanes).toEqual(['traditional-aot', 'native']);
    expect(c.lane).toBe('traditional-aot');
  });
  it('round-trips all four lanes (omits lanes= only for the default three)', () => {
    const all = parseConfig(new URLSearchParams('lanes=traditional,traditional-aot,quarkus-jvm,native'), ['orders']);
    expect(parseConfig(new URLSearchParams(toQuery(all)), ['orders']).lanes).toHaveLength(4);
    const def = parseConfig(new URLSearchParams(''), ['orders']);
    expect(toQuery(def)).not.toContain('lanes=');
  });
  it('parses and serializes aotCache, keeping it whatever the map lane', () => {
    const c = parseConfig(new URLSearchParams('aotCache=rejected&lane=traditional'), ['orders']);
    expect(c.params.aotCache).toBe('rejected');
    expect(toQuery(c)).toContain('aotCache=rejected');
    expect(parseConfig(new URLSearchParams('aotCache=bogus'), ['orders']).params.aotCache).toBe('accepted');
    expect(toQuery(parseConfig(new URLSearchParams(''), ['orders']))).not.toContain('aotCache');
  });
  it('maps the aotcache attribute to the aotCache key', () => {
    expect(queryFromAttributes([{ name: 'aotcache', value: 'rejected' }]).get('aotCache')).toBe('rejected');
  });
  it('parses gc and ram, falling back to the defaults when invalid', () => {
    expect(parse('gc=zgc&ram=1').params).toMatchObject({ gc: 'zgc', ramGb: 1 });
    expect(parse('gc=foo&ram=3').params).toMatchObject({ gc: 'default', ramGb: 2 });
  });
  it('serializes gc and ram only when not default', () => {
    expect(toQuery(parse(''))).toBe('');
    const q = new URLSearchParams(toQuery(parse('gc=g1&ram=8')));
    expect(q.get('gc')).toBe('g1');
    expect(q.get('ram')).toBe('8');
  });
  it('lists gc and ram among the config keys', () => {
    expect(CONFIG_KEYS).toContain('gc');
    expect(CONFIG_KEYS).toContain('ram');
  });
});

describe('threads and io', () => {
  it('parses threads and io, with fallback and clamping', () => {
    expect(parse('').params).toMatchObject({ threads: 'platform', ioMs: 0 });
    expect(parse('threads=virtual&io=50').params).toMatchObject({ threads: 'virtual', ioMs: 50 });
    expect(parse('threads=green&io=abc').params).toMatchObject({ threads: 'platform', ioMs: 0 });
    expect(parse('io=-5').params.ioMs).toBe(0);
    expect(parse('io=5000').params.ioMs).toBe(1000);
    expect(parse('io=12.6').params.ioMs).toBe(13);
  });
  it('serializes threads and io only when not default, and round-trips them', () => {
    expect(toQuery(parse('threads=virtual&io=50'))).toBe('threads=virtual&io=50');
    expect(toQuery(parse(''))).toBe('');
  });
});

describe('types and inline', () => {
  it('parses types and inline, with fallback', () => {
    const p = (q: string) => parseConfig(new URLSearchParams(q), ['orders']).params;
    expect(p('')).toMatchObject({ itemTypes: 2, inlining: true });
    expect(p('types=1').itemTypes).toBe(1);
    expect(p('types=3&inline=0')).toMatchObject({ itemTypes: 3, inlining: false });
    for (const bad of ['0', '4', '2.5', 'x', '']) expect(p(`types=${bad}`).itemTypes).toBe(2);
    expect(p('inline=no').inlining).toBe(true);
  });
  it('round-trips types and inline, and leaves the defaults out', () => {
    const c = parseConfig(new URLSearchParams('types=3&inline=0'), ['orders']);
    expect(toQuery(c)).toBe('types=3&inline=0');
    expect(toQuery(parseConfig(new URLSearchParams('types=2&inline=1'), ['orders']))).toBe('');
  });
});

describe('timeline mode', () => {
  it('parses the timeline mode, its window and recording, with fallback', () => {
    const c = (q: string) => parseConfig(new URLSearchParams(q), ['orders']);
    expect(c('')).toMatchObject({ mode: 'compare', win: 10, rec: 'all' });
    expect(c('mode=timeline&win=2&rec=profile')).toMatchObject({ mode: 'timeline', win: 2, rec: 'profile' });
    for (const bad of ['0', '5', 'x', '']) expect(c(`win=${bad}`).win).toBe(10);
    expect(c('rec=nope').rec).toBe('all');
    expect(toQuery(c('mode=timeline&win=30&rec=default'))).toBe('mode=timeline&win=30&rec=default');
    expect(toQuery(c('win=10&rec=all'))).toBe('');
  });
  it('parses ev, writes it after rec and only in the timeline mode', () => {
    expect(parse('').ev).toBeNull();
    expect(parse('ev=0').ev).toBe(0);
    for (const bad of ['', '-1', '2.5', '1e2', ' 7', 'x', '99999999999999999999']) expect(parse(`ev=${encodeURIComponent(bad)}`).ev, bad).toBeNull();
    expect(toQuery(parse('ev=0&t=3&mode=timeline&rec=default'))).toBe('mode=timeline&rec=default&ev=0&t=3');
    expect(toQuery(parse('mode=timeline'))).toBe('mode=timeline');
    expect(toQuery(parse('ev=12&mode=map'))).toBe('mode=map');
    expect(CONFIG_KEYS[CONFIG_KEYS.indexOf('rec') + 1]).toBe('ev');
    expect(queryFromAttributes([{ name: 'ev', value: '12' }]).toString()).toBe('ev=12');
  });
  it('writes win and rec after zoom, and takes them as element attributes', () => {
    expect(toQuery(parse('rec=profile&t=3&win=2&zoom=memory'))).toBe('zoom=memory&win=2&rec=profile&t=3');
    expect(CONFIG_KEYS.slice(CONFIG_KEYS.indexOf('zoom'), CONFIG_KEYS.indexOf('zoom') + 3)).toEqual(['zoom', 'win', 'rec']);
    const q = queryFromAttributes([{ name: 'win', value: '30' }, { name: 'rec', value: 'default' }]);
    expect(q.toString()).toBe('win=30&rec=default');
  });
});
