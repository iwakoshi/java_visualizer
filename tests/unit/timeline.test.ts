import { fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jfrEvents } from '../../src/engine/jfr';
import { STORY_TOTAL_MS, toStory } from '../../src/engine/timescale';
import type { Params } from '../../src/engine/types';
import EventWindow from '../../src/ui/timeline/EventWindow.svelte';
import TimelineView from '../../src/ui/timeline/TimelineView.svelte';
import { jvContext } from './helpers/jv.svelte';
import { sim, timelineWithStall } from './helpers/pauses';

function mk(over: Parameters<typeof jvContext>[0] = {}) {
  const { ctx, context } = jvContext(over);
  const r = render(TimelineView, { context });
  return { ...r, ctx };
}

const PREFIX = 'java "-XX:StartFlightRecording:filename=app.jfr,settings=';
const COMMANDS = {
  Tudo: `${PREFIX}default,jdk.Compilation#threshold=0ms,jdk.SafepointBegin#threshold=0ms,jdk.ClassLoad#enabled=true" -jar app.jar`,
  default: `${PREFIX}default" -jar app.jar`,
  profile: `${PREFIX}profile" -jar app.jar`,
};
const NATIVE = 'native-image --enable-monitoring=jfr …\n./app -XX:StartFlightRecording=filename=app.jfr';

describe('TimelineView frame', () => {
  it('counts what the chosen recording keeps', async () => {
    const { getByTestId, getByRole } = mk({ mode: 'timeline', lane: 'traditional' });
    expect(getByTestId('timeline-count').textContent).toBe('174 eventos na execução');
    await fireEvent.click(getByRole('button', { name: 'default' }));
    expect(getByTestId('timeline-count').textContent).toBe('Com default: 18 eventos gravados, 156 de fora');
    expect(getByTestId('timeline-command').textContent).toContain('settings=default');
  });

  it('gives the command of each choice on a JVM lane, with no native note', async () => {
    const { getByTestId, getByRole, queryByRole, ctx } = mk({ lane: 'quarkus-jvm' });
    for (const [name, command] of Object.entries(COMMANDS)) {
      await fireEvent.click(getByRole('button', { name }));
      expect(getByTestId('timeline-command').textContent, name).toBe(command);
    }
    expect(ctx.config.rec).toBe('profile');
    expect(queryByRole('link')).toBeNull();
  });

  it('on the native lane, every choice gives the build option and the run one, with the GraalVM docs', async () => {
    const { getByTestId, getByRole } = mk({ lane: 'native' });
    for (const name of Object.keys(COMMANDS)) {
      await fireEvent.click(getByRole('button', { name }));
      expect(getByTestId('timeline-command').textContent, name).toBe(NATIVE);
    }
    expect(getByTestId('timeline-count').textContent).toMatch(/^Com profile: \d+ eventos gravados, \d+ de fora$/);
    expect(getByRole('link').getAttribute('href'))
      .toBe('https://www.graalvm.org/latest/reference-manual/native-image/debugging-and-diagnostics/JFR/');
  });

  it('marks the chosen recording and window, and writes them to the config', async () => {
    const { getByTestId, getByRole, ctx } = mk();
    const pressed = (id: string) => Array.from(getByTestId(id).querySelectorAll('button'), (b) => `${b.textContent!.trim()}:${b.getAttribute('aria-pressed')}`);
    expect(pressed('timeline-rec')).toEqual(['Tudo:true', 'default:false', 'profile:false']);
    expect(pressed('timeline-win')).toEqual(['2 s:false', '10 s:true', '30 s:false']);
    await fireEvent.click(getByRole('button', { name: '30 s' }));
    expect(ctx.config.win).toBe(30);
    expect(pressed('timeline-win')).toEqual(['2 s:false', '10 s:false', '30 s:true']);
    expect(getByRole('group', { name: 'Janela' })).toBe(getByTestId('timeline-win'));
    expect(getByRole('group', { name: 'O que o JFR gravaria' })).toBe(getByTestId('timeline-rec'));
  });

  it('follows the lane selector and the language, and says the values are illustrative', async () => {
    const { getByTestId, getByRole, getByText, ctx } = mk({ lane: 'traditional' });
    expect(getByText('valores ilustrativos, não benchmark')).toBeTruthy();
    await fireEvent.click(getByRole('button', { name: 'Quarkus native (GraalVM AOT)' }));
    expect(ctx.config.lane).toBe('native');
    expect(getByTestId('timeline-count').textContent).not.toContain('174');
    ctx.config.lang = 'en';
    ctx.config.rec = 'default';
    await tick();
    expect(getByTestId('timeline-count').textContent).toMatch(/^With default: \d+ events recorded, \d+ left out$/);
    expect(getByRole('group', { name: 'Window' })).toBeTruthy();
    expect(getByRole('button', { name: 'Everything' })).toBeTruthy();
  });
});

/** The view at run ms `at`, with `over` on top of the default params. */
function at(ms: number, view: Parameters<typeof jvContext>[0] = {}, over: Partial<Params> = {}) {
  const tl = sim(over);
  return mk({ lane: 'traditional', params: tl.params, t: toStory('run', ms, tl), ...view });
}
const rowIds = (root: HTMLElement) => Array.from(root.querySelectorAll('[data-testid="timeline-row"]'), (r) => r.getAttribute('data-row'));
const row = (root: HTMLElement, id: string) => root.querySelector<HTMLElement>(`[data-testid="timeline-row"][data-row="${id}"]`)!;
const marks = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLElement>('[data-testid="timeline-mark"]'));
const summary = (root: HTMLElement, id: string) => row(root, id).querySelector('[role="img"]')!.getAttribute('aria-label')!;
const counted = (root: HTMLElement) => marks(root).reduce((n, m) => n + Number(m.dataset.count), 0);

describe('EventWindow', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows one row per kind of event, with the events of the page', () => {
    const { container, getByTestId } = at(42_000);
    expect(rowIds(container)).toEqual(['stopped', 'gc', 'concurrent', 'c1', 'c2', 'deopt', 'classes']);
    expect(Array.from(container.querySelectorAll('[data-testid="timeline-row"] .name'), (n) => n.textContent))
      .toEqual(['App parada', 'GC', 'GC concorrente', 'C1', 'C2', 'Deopt', 'Classes']);
    expect(getByTestId('timeline-ticks').textContent!.trim().split(/\s{2,}|(?<=s)(?=\d)/)).toEqual(['40 s', '45 s', '50 s']);
    expect(marks(row(container, 'deopt'))).toHaveLength(1);
    const events = jfrEvents(sim().lanes.find((l) => l.lane === 'traditional')!);
    expect(counted(container)).toBe(events.filter((e) => e.start < 50_000 && (e.stopEnd ?? e.end) >= 40_000).length);
    expect(summary(container, 'deopt')).toBe('Deopt. Eventos nesta janela: 1');
    expect(summary(container, 'classes')).toBe('Classes. Eventos nesta janela: 0');
  });

  it('the cursor moves inside the page, and the page turns when it gets to the end', async () => {
    const { container, getByTestId, ctx } = at(42_000);
    expect(parseFloat(getByTestId('timeline-cursor').style.left)).toBeCloseTo(20, 4);
    const before = marks(container);
    ctx.clock.seek(toStory('run', 47_500, ctx.timeline));
    await tick();
    expect(parseFloat(getByTestId('timeline-cursor').style.left)).toBeCloseTo(75, 4);
    expect(marks(container)).toEqual(before);
    ctx.clock.seek(toStory('run', 51_000, ctx.timeline));
    await tick();
    expect(getByTestId('timeline-ticks').textContent).toContain('60 s');
    expect(parseFloat(getByTestId('timeline-cursor').style.left)).toBeCloseTo(10, 4);
    expect(marks(row(container, 'deopt'))).toHaveLength(0);
  });

  it('the very end shows the last full page', () => {
    const { getByTestId } = mk({ lane: 'traditional', win: 30, t: STORY_TOTAL_MS });
    expect(getByTestId('timeline-ticks').textContent).toMatch(/90 s.*105 s.*120 s/);
    expect(getByTestId('timeline-cursor').style.left).toBe('100%');
  });

  it('a compilation left out is an outline, not missing', async () => {
    const { container, ctx } = at(2_000);
    const all = { c1: marks(row(container, 'c1')).length, total: counted(container) };
    expect(all.c1).toBeGreaterThan(0);
    expect(marks(container).every((m) => m.dataset.recorded === 'true')).toBe(true);
    ctx.config.rec = 'default';
    await tick();
    const c1 = marks(row(container, 'c1'));
    expect(c1).toHaveLength(all.c1);
    expect(c1.every((m) => m.dataset.recorded === 'false')).toBe(true);
    expect(counted(container)).toBe(all.total);
    const n = c1.reduce((sum, m) => sum + Number(m.dataset.count), 0);
    expect(summary(container, 'c1')).toBe(`C1. Eventos nesta janela: ${n}. Fora da gravação: ${n}`);
  });

  it('native shows two rows and says why', async () => {
    const { container, getByText, queryByText, ctx } = at(42_000, { lane: 'native' });
    expect(rowIds(container)).toEqual(['stopped', 'gc']);
    expect(getByText('Sem JIT nem carga de classes em execução: tudo isso aconteceu no build.')).toBeTruthy();
    ctx.config.lang = 'en';
    await tick();
    expect(getByText('No JIT and no class loading at run time: all of that happened in the build.')).toBeTruthy();
    expect(row(container, 'stopped').querySelector('.name')!.textContent).toBe('App stopped');
    ctx.config.lane = 'quarkus-jvm';
    await tick();
    expect(queryByText(/^No JIT and no class loading/)).toBeNull();
  });

  it('stopAt=1 keeps the C2 row and says C2 does not run', () => {
    const { container } = at(2_000, {}, { tieredStopAtLevel: 1 });
    expect(marks(row(container, 'c2'))).toHaveLength(0);
    expect(row(container, 'c2').textContent).toContain('O C2 não roda com estes ajustes');
    expect(summary(container, 'c2')).toContain('O C2 não roda com estes ajustes');
    expect(marks(row(container, 'c1')).length).toBeGreaterThan(0);
    expect(row(container, 'c1').textContent).not.toContain('não roda');
  });

  it('without tiered compilation it is the C1 row that says so', () => {
    const { container } = at(2_000, { lang: 'en' }, { tieredCompilation: false });
    expect(row(container, 'c1').textContent).toContain('C1 does not run with these settings');
    expect(row(container, 'c2').textContent).not.toContain('does not run');
  });

  it('during the build it shows the first page and says when the recording starts', async () => {
    const { container, getByTestId, queryByTestId, getByText, queryByText, ctx } = mk({ lane: 'traditional', t: 0 });
    expect(getByText('A gravação começa quando a app inicia.')).toBeTruthy();
    expect(getByTestId('timeline-ticks').textContent).toMatch(/0 s.*5 s.*10 s/);
    expect(rowIds(container)).toHaveLength(7);
    expect(marks(container)).toHaveLength(0);
    expect(queryByTestId('timeline-cursor')).toBeNull();
    ctx.config.lang = 'en';
    await tick();
    expect(getByText('The recording starts when the app starts.')).toBeTruthy();
    ctx.clock.seek(toStory('run', 1_000, ctx.timeline));
    await tick();
    expect(queryByText('The recording starts when the app starts.')).toBeNull();
    expect(getByTestId('timeline-cursor')).toBeTruthy();
    expect(marks(row(container, 'classes')).length).toBeGreaterThan(0);
  });

  it('draws one track per compiler thread, up to 4, and says how many threads there are', () => {
    const tracks = (root: HTMLElement, id: string) => row(root, id).querySelectorAll('.track').length;
    const small = at(12_000).container;           // 4 CPUs: 1 C1 and 2 C2 threads
    expect([tracks(small, 'c1'), tracks(small, 'c2')]).toEqual([1, 2]);
    expect(row(small, 'c2').textContent).toContain('2 threads');
    expect(summary(small, 'c2')).toMatch(/^C2\. 2 threads\. /);
    const big = at(22_000, {}, { cores: 32, load: 100000 }).container;
    expect([tracks(big, 'c1'), tracks(big, 'c2')]).toEqual([4, 4]);
    expect(row(big, 'c2').textContent).toContain('10 threads');
  });

  it('keeps the marks bounded with 32 CPUs and 100,000 req/s', () => {
    const { container } = at(75_000, { win: 30 }, { cores: 32, load: 100000 });
    const gc = marks(row(container, 'gc'));
    expect(gc.length).toBeLessThanOrEqual(201);     // 3 px of the 600 px assumed where nothing is measured
    expect(gc.reduce((n, m) => n + Number(m.dataset.count), 0)).toBeGreaterThan(gc.length);
  });

  it('ZGC old cycles have their own track in the concurrent row', () => {
    const { container } = at(75_000, { win: 30 }, { gc: 'zgc', load: 100000, cores: 32 });
    const [young, old] = Array.from(row(container, 'concurrent').querySelectorAll<HTMLElement>('.track'));
    expect(marks(young).length).toBeGreaterThan(marks(old).length);
    expect(marks(old).length).toBeGreaterThan(0);
  });

  it('a stop draws the arrival and then the stop; an allocation stall has its own name and no arrival', () => {
    const { tl, t: stallAt } = timelineWithStall();
    const { ctx, context } = jvContext({ lane: 'traditional', params: tl.params, t: toStory('run', stallAt, tl), win: 10 });
    Object.defineProperty(ctx, 'timeline', { value: tl });
    const { container, getByTestId } = render(TimelineView, { context });
    const stopped = marks(row(container, 'stopped'));
    const stalls = stopped.filter((m) => m.classList.contains('stall'));
    expect(stalls.map((m) => [m.title, m.dataset.count])).toEqual([['parada por alocação (ZGC)', '1']]);
    expect(stalls[0].children).toHaveLength(0);
    expect(stopped.length).toBeGreaterThan(1);
    for (const m of stopped.filter((x) => x !== stalls[0])) {
      expect(Array.from(m.children, (c) => c.classList[0]).slice(0, 2)).toEqual(['arrival', 'stop']);
    }
    expect(getByTestId('timeline-legend').textContent).toContain('parada por alocação (ZGC)');
  });

  it('a new lane starts with nothing selected: its events are others', async () => {
    const { container, ctx } = at(42_000);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 16));
    await fireEvent.click(row(container, 'deopt').querySelector('[role="img"]')!, { clientX: 0, clientY: 8 });
    expect(container.querySelectorAll('[data-selected="true"]')).toHaveLength(1);
    ctx.config.lane = 'quarkus-jvm';
    await tick();
    expect(container.querySelectorAll('[data-selected="true"]')).toHaveLength(0);
  });

  it('clicking selects the nearest mark, and only within 8 px', async () => {
    const { container } = at(42_000);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 0, 1000, 16));
    const plot = row(container, 'deopt').querySelector('[role="img"]')!;
    const mark = marks(row(container, 'deopt'))[0];       // the deopt of 40 s: x = 100 px
    await fireEvent.click(plot, { clientX: 109, clientY: 8 });
    expect(mark.dataset.selected).toBe('false');
    await fireEvent.click(plot, { clientX: 107, clientY: 8 });
    expect(mark.dataset.selected).toBe('true');
    expect(container.querySelectorAll('[data-selected="true"]')).toHaveLength(1);
  });

  it('a click on a grouped mark selects its first event', async () => {
    const tl = sim({ cores: 32, load: 100000 });
    const { context } = jvContext({ lane: 'traditional', params: tl.params, t: toStory('run', 75_000, tl) });
    const events = jfrEvents(tl.lanes.find((l) => l.lane === 'traditional')!);
    const page = { from: 60_000, to: 90_000 };
    const onSelect = vi.fn();
    const { container } = render(EventWindow, { props: { events, page, selected: null, onSelect }, context });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 16));
    const group = marks(row(container, 'gc')).find((m) => Number(m.dataset.count) > 1)!;
    const x = parseFloat(group.style.getPropertyValue('--x')) / 100;
    await fireEvent.click(row(container, 'gc').querySelector('[role="img"]')!, { clientX: x * 1000, clientY: 8 });
    const first = events.find((e) => e.row === 'gc' && Math.abs((e.start - page.from) / 30_000 - x) < 1e-6)!;
    expect(onSelect.mock.calls).toEqual([[first.id]]);
  });
});
