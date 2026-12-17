import { fireEvent, render, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { describe, expect, it } from 'vitest';
import type { ViewConfig } from '../../src/embed/params';
import { toStory } from '../../src/engine/timescale';
import type { LaneId, Phase } from '../../src/engine/types';
import { t } from '../../src/i18n/i18n';
import type { JvContext } from '../../src/ui/context';
import MapView from '../../src/ui/map/MapView.svelte';
import { jvContext } from './helpers/jv.svelte';

function mk(over: Partial<ViewConfig> = {}) {
  const { ctx, context } = jvContext({ mode: 'map', lang: 'en', zoom: 'memory', ...over });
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
