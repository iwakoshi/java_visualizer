import { fireEvent, render, within } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import type { ViewConfig } from '../../src/embed/params';
import MapView from '../../src/ui/map/MapView.svelte';
import { DEFAULT_PARAMS } from '../../src/embed/params';
import { toStory } from '../../src/engine/timescale';
import { jvContext } from './helpers/jv.svelte';

const BLOCKS = ['source', 'javac', 'classloading', 'memory', 'engine', 'cpu'] as const;

function mk(over: Partial<ViewConfig> = {}) {
  const { ctx, context } = jvContext({ mode: 'map', ...over });
  const r = render(MapView, { context });
  return { ...r, ctx };
}

/** Clicks the zoom button of a level-1 block tile. */
async function zoomInto(root: HTMLElement, block: string) {
  const tile = within(root).getByTestId(`block-${block}`);
  await fireEvent.click(within(tile).getByRole('button'));
}

describe('MapView', () => {
  it('level 1 shows the six blocks', () => {
    const { getByTestId, queryByTestId } = mk();
    for (const b of BLOCKS) expect(getByTestId(`block-${b}`)).toBeTruthy();
    expect(queryByTestId('moved-to-build')).toBeNull();
  });

  it('clicking block-engine zooms into it with the breadcrumb JVM › Execution engine', async () => {
    const { container, getByTestId, queryByTestId, ctx } = mk({ lang: 'en' });
    await zoomInto(container, 'engine');
    expect(ctx.config.zoom).toBe('engine');
    expect(getByTestId('breadcrumb').textContent?.replace(/\s+/g, ' ').trim()).toBe('JVM › Execution engine');
    expect(getByTestId('block-engine').getAttribute('data-zoomed')).toBe('true');
    expect(queryByTestId('block-source')).toBeNull();
  });

  it('clicking JVM in the breadcrumb goes back to the overview', async () => {
    const { container, getByTestId, getByRole, ctx } = mk({ lang: 'en' });
    await zoomInto(container, 'engine');
    await fireEvent.click(within(getByTestId('breadcrumb')).getByRole('button', { name: 'JVM' }));
    expect(ctx.config.zoom).toBeNull();
    for (const b of BLOCKS) expect(getByTestId(`block-${b}`)).toBeTruthy();
    expect(getByRole('navigation').textContent).not.toContain('Execution engine');
  });

  it('native lane + engine zoom shows moved-to-build, whose button opens native-image', async () => {
    const { getByTestId, ctx } = mk({ lane: 'native', zoom: 'engine' });
    const moved = getByTestId('moved-to-build');
    await fireEvent.click(within(moved).getByRole('button'));
    expect(ctx.config.zoom).toBe('native-image');
    expect(ctx.config.lane).toBe('native');
    expect(getByTestId('breadcrumb').textContent).toContain('native-image (GraalVM)');
  });

  it('native lane + classloading zoom also moved to build; quarkus-jvm engine is not', () => {
    const moved = (over: Partial<ViewConfig>) => within(mk(over).container).queryByTestId('moved-to-build');
    expect(moved({ lane: 'native', zoom: 'classloading' })).toBeTruthy();
    expect(moved({ lane: 'quarkus-jvm', zoom: 'engine' })).toBeNull();
  });

  it('augmentation zoom renders its build view placeholder', () => {
    const { getByTestId } = mk({ zoom: 'augmentation' });
    expect(getByTestId('build-view-augmentation').textContent).toContain('Augmentation (Quarkus)');
  });

  it('the lane selector changes config.lane', async () => {
    const { getByTestId, ctx } = mk();
    const sel = getByTestId('lane-selector');
    await fireEvent.click(within(sel).getByRole('button', { name: 'Quarkus native (GraalVM AOT)' }));
    expect(ctx.config.lane).toBe('native');
    expect(within(sel).getByRole('button', { name: 'Quarkus native (GraalVM AOT)' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('with cores=2 the CPU block has 2 cores', () => {
    const { getByTestId } = mk({ params: { ...DEFAULT_PARAMS, cores: 2 } });
    expect(within(getByTestId('block-cpu')).getAllByTestId('core')).toHaveLength(2);
  });

  it('with cpuLimit=1 and cores=64 the CPU block has 1 core', () => {
    const { getByTestId } = mk({ params: { ...DEFAULT_PARAMS, cores: 64, containerCpuLimit: 1 } });
    expect(within(getByTestId('block-cpu')).getAllByTestId('core')).toHaveLength(1);
  });

  it('while running, every core shows a thread and Metaspace lists loaded classes', async () => {
    const { getByTestId, ctx } = mk({ params: { ...DEFAULT_PARAMS, cores: 2 } });
    ctx.clock.seek(toStory('run', 30000, ctx.timeline));
    await Promise.resolve();
    const cores = within(getByTestId('block-cpu')).getAllByTestId('core');
    for (const c of cores) expect(c.querySelector('[data-testid="core-thread"]')).toBeTruthy();
    expect(getByTestId('block-memory').textContent).toContain('PriceCalculator');
  });

  it('the source block highlights a line of PriceCalculator.total before any JIT event', () => {
    const { getByTestId } = mk();
    const active = getByTestId('block-source').querySelector('[data-active="true"]');
    expect(active).toBeTruthy();
    expect(getByTestId('block-source').textContent).toContain('PriceCalculator');
  });
  describe('keyboard focus across zoom', () => {
    it('zooming in focuses the zoomed region; going back focuses the originating tile button', async () => {
      const { getByTestId } = mk({ lang: 'en' });
      const zoomBtn = within(getByTestId('block-engine')).getByRole('button');
      zoomBtn.focus();
      await fireEvent.click(zoomBtn);
      const region = getByTestId('block-engine');
      expect(region.getAttribute('data-zoomed')).toBe('true');
      expect(document.activeElement).toBe(region);

      const back = within(getByTestId('breadcrumb')).getByRole('button', { name: 'JVM' });
      back.focus();
      await fireEvent.click(back);
      expect(document.activeElement).toBe(within(getByTestId('block-engine')).getByRole('button'));
    });

    it('inside a shadow root, zooming in still focuses the zoomed region', async () => {
      const host = document.body.appendChild(document.createElement('div'));
      const root = host.attachShadow({ mode: 'open' });
      const target = root.appendChild(document.createElement('div'));
      const { context } = jvContext({ mode: 'map', lang: 'en' });
      render(MapView, { context, target });
      const zoomBtn = within(target).getByTestId('block-engine').querySelector('button')!;
      zoomBtn.focus();
      expect(root.activeElement).toBe(zoomBtn);
      await fireEvent.click(zoomBtn);
      const region = within(target).getByTestId('block-engine');
      expect(region.getAttribute('data-zoomed')).toBe('true');
      expect(root.activeElement).toBe(region);
      host.remove();
    });

    it('the moved-to-build button hands focus to the native-image view', async () => {
      const { getByTestId } = mk({ lane: 'native', zoom: 'engine' });
      const btn = within(getByTestId('moved-to-build')).getByRole('button');
      btn.focus();
      await fireEvent.click(btn);
      const focused = document.activeElement as HTMLElement;
      expect(focused.hasAttribute('data-zoom-region')).toBe(true);
      expect(focused.contains(getByTestId('build-view-native-image'))).toBe(true);
    });
  });
});
