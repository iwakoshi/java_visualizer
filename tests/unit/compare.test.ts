import { fireEvent, render } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import App from '../../src/ui/App.svelte';
import CompareView from '../../src/ui/compare/CompareView.svelte';
import { DEFAULT_PARAMS } from '../../src/embed/params';
import { ALL_LANES } from '../../src/engine/lanes';
import { jvContext } from './helpers/jv.svelte';
import { STORY_BUILD_MS, STORY_TOTAL_MS, toStory } from '../../src/engine/timescale';

function mk(over: Parameters<typeof jvContext>[0] = {}) {
  const { ctx, context } = jvContext(over);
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

  it('shows the AOT cache lane only when requested, with its build segments', () => {
    expect(mk().container.querySelector('[data-testid="lane-row"][data-lane="traditional-aot"]')).toBeNull();
    const { container } = mk({ lanes: [...ALL_LANES] });
    const row = container.querySelector('[data-testid="lane-row"][data-lane="traditional-aot"]')!;
    expect(row).not.toBeNull();
    const build = row.querySelector('[data-testid="lane-bar"][data-phase="build"]')!;
    expect(build.querySelector('[data-kind="aot.train"]')).not.toBeNull();
    expect(build.querySelector('[data-kind="aot.create"]')).not.toBeNull();
    const bg = (kind: string) => build.querySelector<HTMLElement>(`[data-kind="${kind}"]`)!.style.background;
    expect(bg('aot.train')).toBe('rgb(56, 189, 248)');
    expect(bg('aot.create')).toBe('rgb(125, 211, 252)');
  });

  it('clicking the AOT training segment zooms into the aot-cache block', async () => {
    const { container, onZoom } = mk({ lanes: [...ALL_LANES] });
    await fireEvent.click(seg(container, '[data-lane="traditional-aot"][data-kind="aot.train"]'));
    expect(onZoom).toHaveBeenCalledWith({ lane: 'traditional-aot', block: 'aot-cache' });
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
    expect(getByTestId('breadcrumb').textContent).toContain('Carga de classes');
  });
});

describe('CompareView GC', () => {
  const isPause = (e: { kind: string; data: Record<string, unknown> }) => e.kind.startsWith('gc.') && e.data.pause === true;
  /** Viewbox x of a run ms, as ThroughputChart draws it (W = 1000). */
  const xOf = (tl: Parameters<typeof toStory>[2], ms: number) =>
    ((toStory('run', ms, tl) - STORY_BUILD_MS) / (STORY_TOTAL_MS - STORY_BUILD_MS)) * 1000;
  it('draws one gc-mark per occupied pixel column per visible lane, each lane on its own row, with a title', () => {
    const { container, ctx } = mk({ params: { ...DEFAULT_PARAMS, load: 100000 } });
    const visible = ctx.timeline.lanes.filter((x) => ctx.config.lanes.includes(x.lane));
    const rows = new Set<string>();
    for (const l of visible) {
      const cols = new Set<number>();
      for (const e of l.events.filter((x) => x.phase === 'run' && isPause(x))) {
        const x0 = xOf(ctx.timeline, e.t), x1 = xOf(ctx.timeline, e.t + Number(e.data.durationMs));
        for (let c = Math.floor(x0); c < Math.max(x1, Math.floor(x0) + 1); c++) cols.add(c);
      }
      const marks = [...container.querySelectorAll(`[data-testid="gc-mark"][data-lane="${l.lane}"]`)];
      expect(marks.length, l.lane).toBe(cols.size);
      expect(new Set(marks.map((m) => m.getAttribute('x'))).size, l.lane).toBe(marks.length);
      expect(new Set(marks.map((m) => m.getAttribute('y'))).size, l.lane).toBe(1);
      rows.add(marks[0].getAttribute('y')!);
      expect(marks[0].querySelector('title')?.textContent).toContain('pausa de GC');
    }
    expect(rows.size).toBe(visible.length);
    expect(container.querySelectorAll('[data-testid="gc-mark"]').length).toBeLessThan(1000 * visible.length);
  });
  it('a mostly paused lane reads far darker than ZGC at load=100000', () => {
    const intensity = (gc: 'serial' | 'zgc') => {
      const { container, unmount } = mk({ lanes: ['traditional'], params: { ...DEFAULT_PARAMS, load: 100000, gc } });
      const sum = [...container.querySelectorAll('[data-testid="gc-mark"]')].reduce((a, m) => a + Number(m.getAttribute('data-share')), 0);
      const op = [...container.querySelectorAll('[data-testid="gc-mark"]')].reduce((a, m) => a + Number(m.getAttribute('opacity')), 0);
      unmount();
      return { sum, op };
    };
    const serial = intensity('serial'), zgc = intensity('zgc');
    expect(zgc.sum).toBeLessThan(serial.sum / 20);
    expect(zgc.op).toBeLessThan(serial.op / 3);
  });
  it('hides the marks of a hidden lane', () => {
    const { container } = mk({ lanes: ['traditional'] });
    expect(container.querySelector('[data-testid="gc-mark"][data-lane="quarkus-jvm"]')).toBeNull();
  });
  it('shows the paused share and longest pause per lane', () => {
    const { getAllByTestId } = mk();
    for (const s of getAllByTestId('gc-summary')) expect(s.textContent).toMatch(/em pausa: .*% · maior pausa: .+/);
  });
  it('shows an em dash and no NaN when a lane never paused', () => {
    const { getAllByTestId } = mk({ params: { ...DEFAULT_PARAMS, load: 1 } });
    for (const s of getAllByTestId('gc-summary')) {
      expect(s.textContent).not.toMatch(/NaN|Infinity/);
    }
    expect(getAllByTestId('gc-summary').map((s) => s.textContent).some((x) => x!.includes('maior pausa: —'))).toBe(true);
  });
});
