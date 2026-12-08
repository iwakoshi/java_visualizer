import { fireEvent, render } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import App from '../../src/ui/App.svelte';
import CompareView from '../../src/ui/compare/CompareView.svelte';
import { jvContext } from './helpers/jv.svelte';

function mk() {
  const { ctx, context } = jvContext();
  const onZoom = vi.fn();
  const r = render(CompareView, { props: { onZoom }, context });
  return { ...r, ctx, onZoom };
}

const seg = (root: HTMLElement, sel: string) => {
  const el = root.querySelector<HTMLElement>(`[data-testid="segment"]${sel}`);
  if (!el) throw new Error(`no segment ${sel}`);
  return el;
};

describe('CompareView', () => {
  it('renders one lane-row per active lane (3 by default)', () => {
    const { getAllByTestId } = mk();
    expect(getAllByTestId('lane-row')).toHaveLength(3);
  });

  it('unchecking native leaves 2 lane rows', async () => {
    const { getAllByTestId, getByLabelText, ctx } = mk();
    await fireEvent.click(getByLabelText('Quarkus native (GraalVM AOT)'));
    expect(getAllByTestId('lane-row')).toHaveLength(2);
    expect(ctx.config.lanes).toEqual(['traditional', 'quarkus-jvm']);
  });

  it('clicking a quarkus-jvm C2 segment zooms into the execution engine', async () => {
    const { container, onZoom } = mk();
    await fireEvent.click(seg(container, '[data-lane="quarkus-jvm"][data-label="c2"]'));
    expect(onZoom).toHaveBeenCalledWith({ lane: 'quarkus-jvm', block: 'engine' });
  });

  it('clicking augment.generate zooms into augmentation', async () => {
    const { container, onZoom } = mk();
    await fireEvent.click(seg(container, '[data-lane="quarkus-jvm"][data-kind="augment.generate"]'));
    expect(onZoom).toHaveBeenCalledWith({ lane: 'quarkus-jvm', block: 'augmentation' });
  });

  it('draws one throughput polyline per active lane', async () => {
    const { container, getByLabelText } = mk();
    expect(container.querySelectorAll('svg polyline')).toHaveLength(3);
    await fireEvent.click(getByLabelText('Framework tradicional (reflection em runtime)'));
    expect(container.querySelectorAll('svg polyline')).toHaveLength(2);
  });

  it('labels the runtime startup work as one group, only on the traditional lane', () => {
    const { container } = mk();
    const group = (lane: string) => container.querySelector(`[data-testid="lane-row"][data-lane="${lane}"] [data-testid="startup-group"]`);
    expect(group('traditional')?.textContent).toMatch(/^scan \+ reflection \+ DI · \d+,\d s$/);
    expect(group('quarkus-jvm')).toBeNull();
    expect(group('native')).toBeNull();
    expect(getComputedStyle(group('traditional')!).pointerEvents).toBe('none');
  });

  it('shows the illustrative-values disclaimer', () => {
    const { getByText } = mk();
    expect(getByText(/valores ilustrativos, não benchmark/)).toBeTruthy();
  });

  it('cursor follows the clock story time (also while paused)', async () => {
    const { container, ctx } = mk();
    const cursor = () => container.querySelector<HTMLElement>('[data-testid="chart-cursor"]')!;
    const x0 = cursor().getAttribute('x1');
    ctx.clock.seek(20000);
    await Promise.resolve();
    expect(ctx.clock.playing).toBe(false);
    expect(cursor().getAttribute('x1')).not.toBe(x0);
  });

  it('in the App, clicking a segment opens the map zoomed into its block', async () => {
    const { container, getByTestId } = render(App, { embed: false, config: { lang: 'pt', mode: 'compare' } });
    await fireEvent.click(seg(container, '[data-lane="traditional"][data-kind="cl.scan"]'));
    expect(getByTestId('main-view').getAttribute('data-mode')).toBe('map');
    expect(getByTestId('map-placeholder').textContent).toContain('Carga de classes');
  });
});
