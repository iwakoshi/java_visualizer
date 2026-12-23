import { fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import App from '../../src/ui/App.svelte';
import CompareView from '../../src/ui/compare/CompareView.svelte';
import { chartScale } from '../../src/ui/compare/ThroughputChart.svelte';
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

describe('CompareView pool ceiling', () => {
  const chart = (params: Partial<typeof DEFAULT_PARAMS>, over: Parameters<typeof jvContext>[0] = {}) =>
    mk({ params: { ...DEFAULT_PARAMS, ...params }, ...over });
  const topOfCurves = (root: HTMLElement) =>
    Math.min(...[...root.querySelectorAll('svg polyline')].flatMap((l) => l.getAttribute('points')!.split(' ').map((p) => Number(p.split(',')[1]))));

  it('the ceiling joins the scale only when it is near or below the curves', () => {
    expect(chartScale(3995, 4000)).toEqual({ max: 4000, line: 4000 });
    expect(chartScale(59000, 4000)).toEqual({ max: 59000, line: 4000 });
    expect(chartScale(59000, 200000)).toEqual({ max: 59000, line: null });
    expect(chartScale(59000, null)).toEqual({ max: 59000, line: null });
  });

  it('a ceiling above the curves still shows when the pool is what limits them', () => {
    expect(chartScale(187441, 200000, true)).toEqual({ max: 200000, line: 200000 });
    expect(chartScale(59000, 4000, true)).toEqual({ max: 59000, line: 4000 });
    expect(chartScale(59000, null, true)).toEqual({ max: 59000, line: null });
  });

  it('platform threads with a wait: the curves stay just under the line, and the text says what limits them', () => {
    const { container, getByTestId } = chart({ ioMs: 50, load: 10_000 });
    const line = getByTestId('pool-ceiling');
    const y = Number(line.getAttribute('y1'));
    expect(line.getAttribute('y2')).toBe(line.getAttribute('y1'));
    expect(topOfCurves(container)).toBeGreaterThanOrEqual(y);
    expect(topOfCurves(container) - y).toBeLessThan(5);
    expect(container.querySelector('.max')!.textContent).toBe('4.000');
    expect(getByTestId('pool-ceiling-text').textContent!.trim())
      .toBe('teto de 200 threads de plataforma: ≈ 4.000 req/s · o limite aqui é o número de threads, não a CPU');
  });

  it('blames the threads by capacity: the load does not matter', () => {
    for (const params of [{ ioMs: 50 }, { ioMs: 50, load: 3990 }]) {
      const { getByTestId, unmount } = chart(params);
      expect(getByTestId('pool-ceiling-text').textContent!.trim(), JSON.stringify(params))
        .toBe('teto de 200 threads de plataforma: ≈ 4.000 req/s · o limite aqui é o número de threads, não a CPU');
      unmount();
    }
  });

  it('names only the lanes that reach the ceiling when another one is held by the CPU', async () => {
    // one CPU: the JVM lanes reach the pool limit of about 13,270 req/s, native stops at about 11,900
    const partial = {
      pt: ' · nas pistas que encostam nesse teto, o limite é o número de threads, não a CPU',
      en: ' · in the lanes that reach this ceiling, the limit is the number of threads, not the CPU',
    };
    const { getByTestId, ctx } = chart({ cores: 1, ioMs: 15 });
    const shown = () => getByTestId('pool-ceiling-text').textContent!;
    expect(ctx.config.lanes).toContain('native');
    expect(shown()).toContain(partial.pt);
    ctx.config.lang = 'en';
    await tick();
    expect(shown()).toContain(partial.en);
    ctx.config.lang = 'pt';
    ctx.config.lanes = ctx.config.lanes.filter((l) => l !== 'native');
    await tick();
    expect(shown()).toContain(' · o limite aqui é o número de threads, não a CPU');
    expect(shown()).not.toContain('nas pistas');
  });

  it('many CPUs and a short wait: the line shows above the flat curves, which the pool limits', () => {
    const { container, getByTestId } = chart({ cores: 32, ioMs: 1 });
    expect(getByTestId('pool-ceiling')).toBeTruthy();
    expect(container.querySelector('.max')!.textContent).toBe('200.000');
    expect(getByTestId('pool-ceiling-text').textContent).toContain('o limite aqui é o número de threads');
  });

  it('does not blame the threads when the CPU is the limit, even with the line showing', () => {
    // one CPU serves about 14,900 req/s, just under the ceiling of 15,385
    for (const params of [{ cores: 1, ioMs: 13 }, { cores: 1, ioMs: 13, load: 15_000 }]) {
      const { getByTestId, unmount } = chart(params);
      expect(getByTestId('pool-ceiling'), JSON.stringify(params)).toBeTruthy();
      expect(getByTestId('pool-ceiling-text').textContent, JSON.stringify(params)).toMatch(/^teto de 200 threads de plataforma: ≈ [\d.]+ req\/s$/);
      unmount();
    }
  });

  it('the claim about the limit holds for the whole run: playback does not change it', async () => {
    const { getByTestId, ctx } = chart({ ioMs: 50, load: 10_000 });
    for (const ms of [0, STORY_BUILD_MS + 1, STORY_TOTAL_MS]) {
      ctx.clock.seek(ms);
      await Promise.resolve();
      expect(getByTestId('pool-ceiling-text').textContent, String(ms)).toContain('não a CPU');
    }
  });

  it('virtual threads: the curves pass over the line, which stays as a reference', () => {
    const { container, getByTestId } = chart({ ioMs: 50, threads: 'virtual' });
    expect(topOfCurves(container)).toBeLessThan(Number(getByTestId('pool-ceiling').getAttribute('y1')));
    expect(getByTestId('pool-ceiling-text').textContent!.trim()).toBe('teto de 200 threads de plataforma: ≈ 4.000 req/s');
  });

  it('a ceiling far above the curves: no line, same scale, only the text', () => {
    const { container, getByTestId, queryByTestId, ctx } = chart({ ioMs: 1 });
    expect(queryByTestId('pool-ceiling')).toBeNull();
    const highest = Math.max(...ctx.timeline.lanes.filter((l) => ctx.config.lanes.includes(l.lane)).flatMap((l) => l.throughput.map((p) => p.rps)));
    expect(container.querySelector('.max')!.textContent).toBe(Math.round(highest).toLocaleString('pt-BR'));
    expect(getByTestId('pool-ceiling-text').textContent!.trim()).toBe('teto de 200 threads de plataforma: ≈ 200.000 req/s');
  });

  it('no wait: neither the line nor the text', () => {
    for (const threads of ['platform', 'virtual'] as const) {
      const { queryByTestId, unmount } = chart({ threads });
      expect(queryByTestId('pool-ceiling')).toBeNull();
      expect(queryByTestId('pool-ceiling-text')).toBeNull();
      unmount();
    }
  });

  it('says it in English, with English numbers', () => {
    expect(chart({ ioMs: 50, load: 10_000 }, { lang: 'en' }).getByTestId('pool-ceiling-text').textContent!.trim())
      .toBe('ceiling of 200 platform threads: ≈ 4,000 req/s · the limit here is the number of threads, not the CPU');
  });
});

describe('CompareView JIT text', () => {
  const TYPES3 = 'With 3 item types the price loop costs about 2.7× more, but it is only a small part of each request. Illustrative numbers.';
  const NO_INLINE = 'Without inlining, C2 code loses most of its gain. Illustrative numbers.';
  const chart = (params: Partial<typeof DEFAULT_PARAMS>, over: Parameters<typeof jvContext>[0] = {}) =>
    mk({ lang: 'en', params: { ...DEFAULT_PARAMS, ...params }, ...over });

  it('three item types: the price loop costs more', () => {
    expect(chart({ itemTypes: 3 }).getByTestId('jit-text').textContent!.trim()).toBe(TYPES3);
  });

  it('without inlining: C2 loses most of its gain, and only that text shows', () => {
    for (const params of [{ inlining: false }, { inlining: false, itemTypes: 3 as const }]) {
      const { getAllByTestId, unmount } = chart(params);
      expect(getAllByTestId('jit-text').map((e) => e.textContent!.trim()), JSON.stringify(params)).toEqual([NO_INLINE]);
      unmount();
    }
  });

  it('says it in Portuguese', () => {
    expect(chart({ itemTypes: 3 }, { lang: 'pt' }).getByTestId('jit-text').textContent!.trim())
      .toBe('Com 3 tipos de item, o laço de preços fica cerca de 2,7× mais caro, mas é só uma parte pequena de cada requisição. Valores ilustrativos.');
  });

  it('no text with the default setup, one type, C1 only or only the native lane', () => {
    const cases: [Partial<typeof DEFAULT_PARAMS>, Parameters<typeof jvContext>[0]][] = [
      [{}, {}],
      [{ itemTypes: 1 }, {}],
      [{ itemTypes: 3, tieredStopAtLevel: 1 }, {}],
      [{ inlining: false, tieredStopAtLevel: 1 }, {}],
      [{ itemTypes: 3 }, { lanes: ['native'] }],
      [{ inlining: false }, { lanes: ['native'] }],
    ];
    for (const [params, over] of cases) {
      const { queryByTestId, unmount } = chart(params, over);
      expect(queryByTestId('jit-text'), JSON.stringify([params, over])).toBeNull();
      unmount();
    }
  });

  it('shows below the pool ceiling text when both apply', () => {
    const { getByTestId } = chart({ ioMs: 50, itemTypes: 3 });
    expect(getByTestId('pool-ceiling-text').nextElementSibling).toBe(getByTestId('jit-text'));
  });
});
