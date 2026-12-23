import { fireEvent, render, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { heapLayout } from '../../src/engine/heap';
import { DEFAULT_PARAMS, type ViewConfig } from '../../src/embed/params';
import { toStory } from '../../src/engine/timescale';
import type { LaneId, Phase } from '../../src/engine/types';
import { t } from '../../src/i18n/i18n';
import { fmtMb, fmtPause } from '../../src/ui/map/memory/format';
import type { JvContext } from '../../src/ui/context';
import MapView from '../../src/ui/map/MapView.svelte';
import { jvContext } from './helpers/jv.svelte';

function mk(over: Partial<ViewConfig> = {}) {
  const { ctx, context } = jvContext({ mode: 'map', lang: 'en', zoom: 'memory', lane: 'traditional', ...over });
  const r = render(MapView, { context });
  return { ...r, ctx };
}

async function seek(ctx: JvContext, phase: Phase, simMs: number) {
  ctx.clock.seek(toStory(phase, simMs, ctx.timeline) + 1);
  await tick();
}

const lane = (ctx: JvContext, id: LaneId) => ctx.timeline.lanes.find((l) => l.lane === id)!;
const text = (el: HTMLElement) => el.textContent?.replace(/\s+/g, ' ') ?? '';

describe('memory zoom: metaspace and code cache', () => {
  it('gives the memory tile a zoom button that opens the four bands', async () => {
    const { getByTestId, ctx } = mk({ zoom: null });
    const tile = getByTestId('block-memory');
    await fireEvent.click(within(tile).getByRole('button'));
    expect(ctx.config.zoom).toBe('memory');
    await seek(ctx, 'run', 30000);
    for (const id of ['mem-metaspace', 'mem-codecache', 'mem-stacks', 'mem-heap']) expect(getByTestId(id)).toBeTruthy();
  });

  it('shows the not-started note during the build, with the native wording on native', async () => {
    const { getByTestId, queryByTestId, ctx } = mk({ t: 0 });
    expect(text(getByTestId('mem-not-started'))).toContain(t('mem.notStarted', 'en'));
    expect(queryByTestId('mem-heap')).toBeNull();
    ctx.config.lane = 'native';
    await tick();
    expect(text(getByTestId('mem-not-started'))).toContain(t('mem.notStarted.native', 'en'));
  });

  it('shows the metaspace in MB with the app classes; native says it came from the build', async () => {
    const { getByTestId, ctx } = mk();
    await seek(ctx, 'run', 30000);
    const meta = getByTestId('mem-metaspace');
    expect(text(meta)).toMatch(/\d+(\.\d+)? MB/);
    expect(text(meta)).toContain('PriceCalculator');
    ctx.config.lane = 'native';
    await tick();
    expect(text(getByTestId('mem-metaspace'))).toContain(t('mem.fromBuild', 'en'));
    expect(text(getByTestId('mem-codecache'))).toContain(t('mem.fromBuild', 'en'));
    expect(text(getByTestId('mem-codecache'))).not.toContain(t('mem.reserved', 'en'));
  });

  it('lists the code cache segments with the JDK 25 sizes, in the reader language', async () => {
    const { getByTestId, ctx } = mk();
    await seek(ctx, 'run', 30000);
    const cc = text(getByTestId('mem-codecache'));
    for (const v of ['240', '5.6', '117.2']) expect(cc).toContain(v);
    ctx.config.lang = 'pt';
    await tick();
    expect(text(getByTestId('mem-codecache'))).toContain('5,6');
  });

  it('places compiled hot methods in their segment and marks the replaced code', async () => {
    const { getByTestId, ctx } = mk();
    const c2 = lane(ctx, 'traditional').events.find((e) => e.kind === 'jit.compiled' && e.data.method === 'PriceCalculator.total' && e.data.tier === 4)!;
    await seek(ctx, 'run', c2.t);
    const cc = getByTestId('mem-codecache');
    const blobs = within(cc).getAllByTestId('blob');
    expect(blobs.some((b) => b.dataset.tier === '4' && b.dataset.segment === 'non-profiled' && b.dataset.discarded === 'false')).toBe(true);
    expect(blobs.some((b) => b.dataset.tier === '3' && b.dataset.segment === 'profiled' && b.dataset.discarded === 'true')).toBe(true);
    const seg = within(cc).getByTestId('segment-non-profiled');
    expect(within(seg).getAllByTestId('blob').every((b) => b.dataset.segment === 'non-profiled')).toBe(true);
  });

  it('shows tier 2 code in profiled on the AOT cache lane', async () => {
    const { getByTestId, ctx } = mk({ lane: 'traditional-aot', lanes: ['traditional', 'traditional-aot'] });
    const t2 = lane(ctx, 'traditional-aot').events.find((e) => e.kind === 'jit.compiled' && e.data.tier === 2 && e.data.method === 'PriceCalculator.total')!;
    await seek(ctx, 'run', t2.t);
    const blobs = within(getByTestId('mem-codecache')).getAllByTestId('blob');
    expect(blobs.some((b) => b.dataset.tier === '2' && b.dataset.segment === 'profiled')).toBe(true);
  });

  it('counts the other compiled methods of the app', async () => {
    const { getByTestId, ctx } = mk();
    await seek(ctx, 'run', 60000);
    const others = ctx.state.lanes.traditional.memory!.codeCache!.others;
    const line = text(getByTestId('mem-codecache-others'));
    expect(line).toContain(String(others.profiled + others['non-profiled']));
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('memory zoom: stacks and heap', () => {
  it('shows one stack per thread with 1 MB reserved, and only main before ready', async () => {
    const { getByTestId, ctx } = mk();
    const tr = lane(ctx, 'traditional');
    await seek(ctx, 'run', tr.readyMs / 2);
    const before = within(getByTestId('mem-stacks')).getAllByTestId('stack');
    expect(before.map((x) => x.dataset.thread)).toEqual(['main']);
    await seek(ctx, 'run', 60000);
    const after = within(getByTestId('mem-stacks')).getAllByTestId('stack');
    expect(after).toHaveLength(ctx.state.lanes.traditional.threads.length);
    expect(text(getByTestId('mem-stacks'))).toContain('1 MB');
  });

  it('ends the worker stack in the active method', async () => {
    const { getByTestId, ctx } = mk();
    await seek(ctx, 'run', 60000);
    const worker = within(getByTestId('mem-stacks')).getAllByTestId('stack').find((x) => x.dataset.thread === 'worker-1')!;
    const frames = within(worker).getAllByTestId('frame').map((f) => f.textContent?.trim());
    expect(frames[0]).toContain('OrderService.process');
  });

  it('shows the max heap from the memory setting and drops the simplification label', async () => {
    const { getByTestId, ctx } = mk();
    await seek(ctx, 'run', 30000);
    expect(text(getByTestId('mem-heap'))).not.toContain('simplified collection');
    expect(text(getByTestId('mem-heap'))).toContain('512 MB');
    ctx.config.lang = 'pt';
    await tick();
    expect(text(getByTestId('mem-heap'))).not.toContain('coleta simplificada');
    ctx.config.params = { ...DEFAULT_PARAMS, ramGb: 8 };
    await tick();
    expect(text(getByTestId('mem-heap'))).toContain('2.048 MB');
  });

  it('fills eden by edenMb and counts the young collections', async () => {
    const { getByTestId, ctx } = mk({ params: { ...DEFAULT_PARAMS, gc: 'serial' } });
    await seek(ctx, 'run', 50000);
    const h = ctx.state.lanes.traditional.memory!.heap;
    const fill = getByTestId('heap-eden').querySelector<HTMLElement>('.fill')!;
    expect(parseFloat(fill.style.width)).toBeCloseTo((h.edenMb / heapLayout(DEFAULT_PARAMS).edenMb) * 100, 4);
    const young = lane(ctx, 'traditional').events.filter((e) => e.kind === 'gc.young' && e.t <= ctx.state.simMs).length;
    expect(text(getByTestId('gc-count-young'))).toContain(String(young));
  });

  it('shows a full image heap on native only', async () => {
    const { getByTestId, queryByTestId, ctx } = mk();
    await seek(ctx, 'run', 30000);
    expect(queryByTestId('heap-image')).toBeNull();
    ctx.config.lane = 'native';
    await tick();
    expect(getByTestId('heap-image')).toBeTruthy();
  });

  it('animates heap bars only when motion is allowed', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: true, media: q }));
    const r1 = mk({ params: { ...DEFAULT_PARAMS, gc: 'serial' } });
    await seek(r1.ctx, 'run', 30000);
    expect(r1.getByTestId('heap-eden').querySelector<HTMLElement>('.fill')!.dataset.motion).toBe('false');
    r1.unmount();
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: false, media: q }));
    const r2 = mk({ params: { ...DEFAULT_PARAMS, gc: 'serial' } });
    await seek(r2.ctx, 'run', 30000);
    expect(r2.getByTestId('heap-eden').querySelector<HTMLElement>('.fill')!.dataset.motion).toBe('true');
  });
});

describe('memory miniature', () => {
  it('shows four live values and no illustrative label', async () => {
    const { getByTestId, ctx } = mk({ zoom: null });
    await seek(ctx, 'run', 30000);
    const tile = getByTestId('block-memory');
    expect(within(tile).getAllByTestId('mini-bar')).toHaveLength(4);
    expect(text(tile)).not.toContain(t('map.illustrative', 'en'));
    expect(text(tile)).toMatch(/\d+(\.\d+)? MB/);
  });
});

describe('memory zoom: final review fixes', () => {
  it('shows a single 48 MB code cache without tiered compilation', async () => {
    const { getByTestId, queryByTestId, ctx } = mk({ params: { ...DEFAULT_PARAMS, tieredCompilation: false } });
    await seek(ctx, 'run', 60000);
    expect(queryByTestId('segment-profiled')).toBeNull();
    expect(getByTestId('segment-unified')).toBeTruthy();
    expect(text(getByTestId('mem-codecache'))).toContain('48 MB');
    expect(text(getByTestId('mem-codecache'))).not.toContain('240');
  });

  it('holds the eden bar and highlights the counter when collections are too fast to animate', async () => {
    const fast = mk({ params: { ...DEFAULT_PARAMS, gc: 'serial', load: 100000 } });
    await seek(fast.ctx, 'run', 60000);
    expect(fast.getByTestId('heap-gcs').dataset.fast).toBe('true');
    expect(fast.getByTestId('heap-eden').dataset.fast).toBe('true');
    expect(text(fast.getByTestId('heap-eden'))).toContain(t('mem.heap.fast', 'en'));
    fast.unmount();
    const slow = mk();
    await seek(slow.ctx, 'run', 60000);
    expect(slow.getByTestId('heap-gcs').dataset.fast).toBe('false');
  });
});

describe('memory miniature at high load', () => {
  it('holds the heap bar instead of flickering', async () => {
    const { getAllByTestId, ctx } = mk({ zoom: null, params: { ...DEFAULT_PARAMS, load: 100000 } });
    await seek(ctx, 'run', 60000);
    const heap = getAllByTestId('mini-bar').at(-1)!;
    expect(heap.dataset.fast).toBe('true');
  });
});


const gcEvents = (ctx: JvContext, id: LaneId) =>
  lane(ctx, id).events.filter((e) => e.phase === 'run' && e.kind.startsWith('gc.') && e.t <= ctx.state.simMs);

describe('heap band: shape by collector', () => {
  it('draws Serial and Parallel as contiguous eden, survivor and old sized from the layout', async () => {
    for (const gc of ['serial', 'parallel'] as const) {
      const { getByTestId, queryByTestId, ctx, unmount } = mk({ params: { ...DEFAULT_PARAMS, gc, ramGb: 1 } });
      await seek(ctx, 'run', 30000);
      const hl = heapLayout(ctx.timeline.params);
      expect(getByTestId('mem-heap-shape').dataset.collector).toBe(gc);
      for (const [id, mb] of [['eden', hl.edenMb], ['survivor', hl.survivorMb], ['old', hl.oldMb]] as const) {
        const area = getByTestId(`heap-${id}`);
        expect(parseFloat(area.style.flexGrow)).toBeCloseTo(mb / hl.heapMb, 6);
        expect(text(area)).toContain(String(Math.round(mb * 10) / 10));
      }
      expect(queryByTestId('g1-grid')).toBeNull();
      expect(queryByTestId('zgc-pages')).toBeNull();
      unmount();
    }
  });

  it('draws G1 as a grid of regions with roles, saying how many regions a cell holds when it groups', async () => {
    const { getByTestId, queryByTestId, ctx } = mk({ params: { ...DEFAULT_PARAMS, gc: 'g1', ramGb: 2 } });
    await seek(ctx, 'run', 30000);
    const grid = getByTestId('g1-grid');
    const cells = within(grid).getAllByTestId('cell');
    expect(cells).toHaveLength(256);
    const roles = new Set(cells.map((c) => c.dataset.role));
    for (const r of roles) expect(['free', 'eden', 'survivor', 'old']).toContain(r);
    expect(roles.has('old')).toBe(true);
    expect(text(getByTestId('grid-note'))).toContain('2');
    expect(text(getByTestId('grid-note'))).toContain('1 MB');
    expect(queryByTestId('heap-eden')).toBeNull();
    ctx.config.params = { ...DEFAULT_PARAMS, gc: 'g1', ramGb: 1 };
    await tick();
    expect(within(getByTestId('g1-grid')).getAllByTestId('cell')).toHaveLength(256);
    expect(text(getByTestId('grid-note'))).not.toMatch(/\d+ (regions|regiões) /);
  });

  it('redraws the region grid from scratch when the lane changes, so one lane\'s roles never leak into another', async () => {
    const { getByTestId, ctx } = mk({ params: { ...DEFAULT_PARAMS, gc: 'g1', ramGb: 2 } });
    await seek(ctx, 'run', 30000);
    const before = getByTestId('g1-grid');
    ctx.config.lane = 'quarkus-jvm';
    await tick();
    const after = getByTestId('g1-grid');
    expect(after).not.toBe(before);
    expect(after.isConnected).toBe(true);
  });

  it('draws ZGC as pages colored by generation, with a cycle marker while a cycle runs', async () => {
    const { getByTestId, queryByTestId, ctx } = mk({ params: { ...DEFAULT_PARAMS, gc: 'zgc', ramGb: 1, load: 20000 } });
    const cyc = lane(ctx, 'traditional').events.find((e) => e.kind === 'gc.concurrent' && e.t > 30000 && Number(e.data.concurrentMs) > 20)!;
    await seek(ctx, 'run', cyc.t + Number(cyc.data.concurrentMs) / 2);
    expect(ctx.state.lanes.traditional.gc.concurrentThreads).toBeGreaterThan(0);
    const pages = getByTestId('zgc-pages');
    const gens = new Set(within(pages).getAllByTestId('cell').map((c) => c.dataset.gen));
    expect(gens.has('young') || gens.has('old')).toBe(true);
    for (const g of gens) expect(['free', 'young', 'old']).toContain(g);
    expect(text(getByTestId('heap-cycle'))).toContain(t('mem.heap.cycle.zgc', 'en'));
    await seek(ctx, 'run', cyc.t - 1);
    if (ctx.state.lanes.traditional.gc.concurrentThreads === 0) expect(queryByTestId('heap-cycle')).toBeNull();
  });

  it('shows the image heap and the Serial shape on native, whatever the gc setting', async () => {
    const { getByTestId, queryByTestId, ctx } = mk({ lane: 'native', params: { ...DEFAULT_PARAMS, gc: 'g1' } });
    await seek(ctx, 'run', 30000);
    expect(getByTestId('heap-image')).toBeTruthy();
    expect(getByTestId('heap-eden')).toBeTruthy();
    expect(getByTestId('mem-heap-shape').dataset.collector).toBe('serial');
    expect(queryByTestId('g1-grid')).toBeNull();
  });
});

describe('heap band: counters and objects', () => {
  it('counts the collections of each kind the collector has, the last freed MB and the longest pause', async () => {
    const kinds = { serial: ['young', 'full'], parallel: ['young', 'full'], g1: ['young', 'mixed', 'concurrent'], zgc: ['concurrent'] } as const;
    for (const [gc, shown] of Object.entries(kinds)) {
      const { getByTestId, queryByTestId, ctx, unmount } = mk({ params: { ...DEFAULT_PARAMS, gc: gc as 'g1', ramGb: 1, load: 20000 } });
      await seek(ctx, 'run', 90000);
      const ev = gcEvents(ctx, 'traditional');
      for (const k of shown) expect(text(getByTestId(`gc-count-${k}`))).toContain(String(ev.filter((e) => e.kind === `gc.${k}`).length));
      if (gc === 'zgc') expect(queryByTestId('gc-count-young')).toBeNull();
      if (gc !== 'g1') expect(queryByTestId('gc-count-mixed')).toBeNull();
      const freed = ev.filter((e) => Number(e.data.freedMb) > 0).at(-1)!;
      expect(text(getByTestId('gc-last-freed'))).toContain(fmtMb(Number(freed.data.freedMb), 'en'));
      const max = Math.max(...ev.filter((e) => e.data.pause === true).map((e) => Number(e.data.durationMs)));
      expect(text(getByTestId('gc-max-pause'))).toContain(fmtPause(max, 'en'));
      unmount();
    }
  }, 30_000);   // four full simulations and mounts: generous timeout for a loaded parallel suite

  it('shows "—" for the longest pause before any collection, never NaN', async () => {
    const { getByTestId, ctx } = mk({ params: { ...DEFAULT_PARAMS, load: 1 } });
    await seek(ctx, 'run', lane(ctx, 'traditional').readyMs + 100);
    expect(text(getByTestId('gc-max-pause'))).toContain('—');
    expect(text(getByTestId('mem-heap'))).not.toMatch(/NaN|Infinity/);
  });

  it('draws illustrative object dots, born in eden, and says they are not 1:1', async () => {
    const { getByTestId, ctx } = mk();
    await seek(ctx, 'run', 30000);
    const objs = getByTestId('heap-objects');
    const dots = within(objs).queryAllByTestId('obj');
    expect(dots.length).toBeGreaterThan(0);
    expect(dots.every((d) => ['eden', 'survivor', 'old'].includes(d.dataset.area!))).toBe(true);
    expect(text(objs)).toContain(t('mem.heap.objectsNote', 'en'));
  });

  it('changing the collector re-renders without a collection animation', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: false, media: q }));
    const { getByTestId, container, ctx } = mk({ params: { ...DEFAULT_PARAMS, gc: 'serial' } });
    await seek(ctx, 'run', 30000);
    await seek(ctx, 'run', 30020);
    // motion is allowed and, between two frames with no collection, the bars do animate
    expect(getByTestId('heap-eden').querySelector<HTMLElement>('.fill')!.dataset.motion).toBe('true');
    expect(getByTestId('heap-gcs').dataset.fast).toBe('false');
    expect(container.querySelectorAll('[data-testid=mem-heap] .animate').length).toBeGreaterThan(0);
    ctx.config.params = { ...DEFAULT_PARAMS, gc: 'parallel' };
    await tick();
    expect(getByTestId('mem-heap-shape').dataset.collector).toBe('parallel');
    expect(container.querySelectorAll('[data-testid=mem-heap] .animate')).toHaveLength(0);
    ctx.config.params = { ...DEFAULT_PARAMS, gc: 'g1' };
    await tick();
    expect(within(getByTestId('g1-grid')).getAllByTestId('cell')).toHaveLength(256);
    expect(container.querySelectorAll('[data-testid=mem-heap] .animate')).toHaveLength(0);
    ctx.config.params = { ...DEFAULT_PARAMS, gc: 'g1', ramGb: 4 };
    await tick();
    const roles = within(getByTestId('g1-grid')).getAllByTestId('cell').map((c) => c.dataset.role);
    expect(roles).toHaveLength(256);
    expect(container.querySelectorAll('[data-testid=mem-heap] .animate')).toHaveLength(0);
  });
});

describe('memory miniature: heap size', () => {
  it('shows the max heap of the memory setting in the heap row', async () => {
    const { getAllByTestId, ctx } = mk({ zoom: null, params: { ...DEFAULT_PARAMS, ramGb: 1 } });
    await seek(ctx, 'run', 30000);
    expect(text(getAllByTestId('mini-bar').at(-1)!)).toContain('256 MB');
    ctx.config.params = { ...DEFAULT_PARAMS, ramGb: 4 };
    await tick();
    expect(text(getAllByTestId('mini-bar').at(-1)!)).toContain('1,024 MB');
  });
});

describe('memory zoom: stacks of the app threads', () => {
  const stacksOf = async (params: Partial<typeof DEFAULT_PARAMS>, lang: 'pt' | 'en' = 'pt') => {
    const r = mk({ lang, params: { ...DEFAULT_PARAMS, ...params } });
    await seek(r.ctx, 'run', 100_000);
    return r;
  };

  it('platform threads with a wait: the pool and its reserved stacks', async () => {
    const { getByTestId, queryByTestId } = await stacksOf({ ioMs: 50 });
    expect(text(within(getByTestId('mem-stacks')).getByTestId('stacks-pool')).trim())
      .toBe('pool: até 200 threads, 1 MB reservado cada (reservar não é usar)');
    expect(queryByTestId('stacks-virtual')).toBeNull();
  });

  it('virtual threads: the stacks of the unmounted ones are in the heap, next to the carrier stacks', async () => {
    const { getByTestId, getAllByTestId, queryByTestId, ctx } = await stacksOf({ ioMs: 50, load: 10_000, threads: 'virtual' });
    expect(ctx.state.lanes.traditional.flight!.waiting).toBe(500);
    expect(text(getByTestId('stacks-virtual')).trim()).toBe('≈ 500 pilhas de threads virtuais guardadas no heap');
    expect(getAllByTestId('stack').some((x) => x.dataset.thread!.startsWith('ForkJoinPool-1-worker-'))).toBe(true);
    expect(queryByTestId('stacks-pool')).toBeNull();
  });

  it('the caption limits the reserved stack to platform threads when requests run on virtual ones', async () => {
    const { getByTestId, ctx } = await stacksOf({ threads: 'virtual' });
    const caption = () => text(getByTestId('mem-stacks'));
    expect(caption()).toContain('Cada thread de plataforma tem a sua pilha, reservada');
    ctx.config.lang = 'en';
    await tick();
    expect(caption()).toContain('Every platform thread has its own stack, reserved');
    ctx.config.params.threads = 'platform';
    await tick();
    expect(caption()).toContain('Every thread has its own stack, reserved');
    ctx.config.lang = 'pt';
    await tick();
    expect(caption()).toContain('Cada thread tem a sua pilha, reservada');
  });

  it('writes a single unmounted thread in the singular', async () => {
    const { getByTestId, ctx } = await stacksOf({ ioMs: 50, load: 40, threads: 'virtual' });
    expect(ctx.state.lanes.traditional.flight!.waiting).toBe(1);
    expect(text(getByTestId('stacks-virtual')).trim()).toBe('≈ 1 pilha de thread virtual guardada no heap');
    ctx.config.lang = 'en';
    await tick();
    expect(text(getByTestId('stacks-virtual')).trim()).toBe('≈ 1 virtual thread stack kept in the heap');
  });

  it('writes the count in the reader language', async () => {
    const { getByTestId, ctx } = await stacksOf({ ioMs: 1000, load: 10_000, threads: 'virtual' }, 'en');
    const n = ctx.state.lanes.traditional.flight!.waiting.toLocaleString('en-US');
    expect(n).toContain(',');
    expect(text(getByTestId('stacks-virtual')).trim()).toBe(`≈ ${n} virtual thread stacks kept in the heap`);
  });

  it('defaults, and a lane that is not ready yet: neither line', async () => {
    const d = await stacksOf({});
    for (const id of ['stacks-pool', 'stacks-virtual']) expect(d.queryByTestId(id), id).toBeNull();
    d.unmount();
    const r = mk({ params: { ...DEFAULT_PARAMS, ioMs: 50 } });
    await seek(r.ctx, 'run', lane(r.ctx, 'traditional').readyMs / 2);
    expect(r.getByTestId('mem-stacks')).toBeTruthy();
    expect(r.queryByTestId('stacks-pool')).toBeNull();
  });
});
