import { fireEvent, render, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { heapLayout } from '../../src/engine/heap';
import { DEFAULT_PARAMS, type ViewConfig } from '../../src/embed/params';
import { toStory } from '../../src/engine/timescale';
import type { LaneId, Phase } from '../../src/engine/types';
import { t } from '../../src/i18n/i18n';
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

  it('shows the example max heap and the simplification label in both languages', async () => {
    const { getByTestId, ctx } = mk();
    await seek(ctx, 'run', 30000);
    expect(text(getByTestId('mem-heap'))).toContain('simplified collection — detailed GC comes in the next phase');
    expect(text(getByTestId('mem-heap'))).toContain('512 MB');
    ctx.config.lang = 'pt';
    await tick();
    expect(text(getByTestId('mem-heap'))).toContain('coleta simplificada — o GC detalhado vem na próxima fase');
  });

  it('fills eden by edenMb and counts the young collections', async () => {
    const { getByTestId, ctx } = mk();
    await seek(ctx, 'run', 50000);
    const h = ctx.state.lanes.traditional.memory!.heap;
    const fill = getByTestId('heap-eden').querySelector<HTMLElement>('.fill')!;
    expect(parseFloat(fill.style.width)).toBeCloseTo((h.edenMb / heapLayout(DEFAULT_PARAMS).edenMb) * 100, 4);
    expect(text(getByTestId('heap-gcs'))).toContain(String(h.youngGcs));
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
    const r1 = mk();
    await seek(r1.ctx, 'run', 30000);
    expect(r1.getByTestId('heap-eden').querySelector<HTMLElement>('.fill')!.dataset.motion).toBe('false');
    r1.unmount();
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: false, media: q }));
    const r2 = mk();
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
    const fast = mk({ params: { ...DEFAULT_PARAMS, load: 100000 } });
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

