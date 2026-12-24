import { fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseConfig, toQuery } from '../../src/embed/params';
import { jfrEvents, type JfrEvent } from '../../src/engine/jfr';
import { STORY_BUILD_MS, STORY_TOTAL_MS, toSim, toStory } from '../../src/engine/timescale';
import { t } from '../../src/i18n/i18n';
import type { LaneId, Params, Timeline, TimelineEvent } from '../../src/engine/types';
import { SCENARIOS } from '../../src/scenarios';
import ShareDialog from '../../src/ui/share/ShareDialog.svelte';
import EventWindow from '../../src/ui/timeline/EventWindow.svelte';
import { blockOf, chosenEvent, latestAt, seekTarget } from '../../src/ui/timeline/selection';
import TimelineView from '../../src/ui/timeline/TimelineView.svelte';
import { jvContext } from './helpers/jv.svelte';
import { sim, timelineWithStall, withEvents } from './helpers/pauses';

function mk(over: Parameters<typeof jvContext>[0] = {}) {
  const { ctx, context } = jvContext(over);
  const r = render(TimelineView, { context });
  return { ...r, ctx };
}

const PREFIX = 'java "-XX:StartFlightRecording:filename=app.jfr,settings=';
const COMMANDS = {
  Tudo: `${PREFIX}default,jdk.Compilation#threshold=0ms,jdk.SafepointBegin#threshold=0ms,jdk.ClassLoad#enabled=true,jdk.CompilerInlining#enabled=true" -jar app.jar`,
  default: `${PREFIX}default" -jar app.jar`,
  profile: `${PREFIX}profile" -jar app.jar`,
};
const NATIVE_RUN = 'native-image --enable-monitoring=jfr …\n./app -XX:StartFlightRecording=filename=app.jfr';
const NATIVE = { Tudo: NATIVE_RUN, default: `${NATIVE_RUN},settings=default.jfc`, profile: `${NATIVE_RUN},settings=profile.jfc` };

describe('TimelineView frame', () => {
  it('the tour names the three modes on its toolbar step', () => {
    expect(t('tour.toolbar', 'pt')).toContain('Mapa, Comparar e Linha do tempo são três formas de ver a mesma execução.');
    expect(t('tour.toolbar', 'en')).toContain('Map, Compare and Timeline are three ways to see the same run.');
  });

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

  it('on the native lane, each choice gives the build option and its run one, with the GraalVM docs', async () => {
    const { getByTestId, getByRole } = mk({ lane: 'native' });
    for (const [name, command] of Object.entries(NATIVE)) {
      await fireEvent.click(getByRole('button', { name }));
      expect(getByTestId('timeline-command').textContent, name).toBe(command);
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
    expect(getByText('Sem JIT nem carga de classes em execução: o código já foi compilado (AOT) e as classes já foram carregadas no build.')).toBeTruthy();
    ctx.config.lang = 'en';
    await tick();
    expect(getByText('No JIT and no class loading at run time: the code was compiled ahead of time (AOT) and the classes were loaded in the build.')).toBeTruthy();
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

  it('says when a strip holds several compiler threads', async () => {
    const legend = (r: ReturnType<typeof at>) => r.getByTestId('timeline-legend').textContent;
    const eight = at(12_000, {}, { cores: 8 });
    expect(legend(eight)).not.toContain('cada faixa reúne várias threads');
    eight.unmount();
    const sixteen = at(12_000, {}, { cores: 16 });           // 4 C1 and 8 C2 threads
    expect(legend(sixteen)).toContain('cada faixa reúne várias threads');
    sixteen.ctx.config.lang = 'en';
    await tick();
    expect(legend(sixteen)).toContain('each strip holds several threads');
    sixteen.ctx.config.lane = 'native';
    await tick();
    expect(legend(sixteen)).not.toContain('each strip holds several threads');
  });

  it('keeps the marks bounded with 32 CPUs and 100,000 req/s', () => {
    const { container } = at(75_000, { win: 30 }, { cores: 32, load: 100000 });
    const gc = marks(row(container, 'gc'));
    expect(gc.length).toBeLessThanOrEqual(201);     // 3 px of the 600 px assumed where nothing is measured
    expect(gc.reduce((n, m) => n + Number(m.dataset.count), 0)).toBeGreaterThan(gc.length);
  });

  it('keeps the whole view under 2,500 elements with 32 CPUs, 100,000 req/s and the 30 s window', () => {
    for (const ms of [0, 45_000, 75_000, 120_000]) {
      const { container, unmount } = at(ms, { win: 30 }, { cores: 32, load: 100000 });
      expect(marks(container).length, `marks at ${ms}`).toBeGreaterThan(0);
      expect(container.querySelectorAll('*').length, `elements at ${ms}`).toBeLessThan(2500);
      unmount();
    }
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

  it('a new lane keeps the selection only if it has that same event at that instant', async () => {
    const { container, ctx } = at(42_000);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 16));
    await fireEvent.click(row(container, 'deopt').querySelector('[role="img"]')!, { clientX: 0, clientY: 8 });
    expect(container.querySelectorAll('[data-selected="true"]')).toHaveLength(1);
    ctx.config.lane = 'native';
    await tick();
    expect(container.querySelectorAll('[data-selected="true"]')).toHaveLength(0);
    ctx.config.lane = 'quarkus-jvm';           // the same deopt, at 40 s and with the same index
    await tick();
    expect(container.querySelectorAll('[data-selected="true"]')).toHaveLength(1);
    expect(row(container, 'deopt').querySelector('[data-selected="true"]')).not.toBeNull();
  });

  it('clicking selects the nearest mark, and only within 8 px', async () => {
    const { container } = at(42_000);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 0, 1000, 16));
    const plot = row(container, 'deopt').querySelector('[role="img"]')!;
    const mark = marks(row(container, 'deopt'))[0];       // the deopt of 40 s: drawn from 100 to 103 px
    await fireEvent.click(plot, { clientX: 112, clientY: 8 });
    expect(mark.dataset.selected).toBe('false');
    await fireEvent.click(plot, { clientX: 110, clientY: 8 });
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

const lane = (tl: Timeline, id: LaneId) => tl.lanes.find((l) => l.lane === id)!;
const text = (el: HTMLElement) => el.textContent!.replace(/\s+/g, ' ').trim();
const box = (width: number, height = 16) => vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, width, height));
const plot = (root: HTMLElement, id: string) => row(root, id).querySelector('[role="img"]')!;
const selectedMarks = (root: HTMLElement) => root.querySelectorAll('[data-selected="true"]');
/** The view with `tl` in place of the simulated timeline, at run ms `ms`. */
function withTimeline(tl: Timeline, ms: number, view: Parameters<typeof jvContext>[0] = {}) {
  const { ctx, context } = jvContext({ lane: 'traditional', params: tl.params, t: Math.ceil(toStory('run', ms, tl)), ...view });
  Object.defineProperty(ctx, 'timeline', { value: tl });
  return { ...render(TimelineView, { context }), ctx };
}

describe('selection rules', () => {
  it('seekTarget is a whole story ms, at most 6 run ms after the event starts', () => {
    const tl = sim({});
    for (const e of jfrEvents(lane(tl, 'traditional'))) {
      const t = toSim(seekTarget(e, tl), tl).simMs;
      expect(Number.isInteger(seekTarget(e, tl))).toBe(true);
      expect(t).toBeGreaterThanOrEqual(e.start - 1e-6);
      expect(t - e.start).toBeLessThan(6);
    }
  });

  it.each<Partial<Params>>([{}, { cores: 32 }, { tieredCompilation: false }, { tieredStopAtLevel: 1 }, { gc: 'zgc' }])(
    'a clicked event is still the shown one when its link is opened (Review Focus 1): %o', (over) => {
      const tl = sim(over);
      const known = Object.keys(SCENARIOS);
      const base = parseConfig(new URLSearchParams('mode=timeline'), known);
      for (const l of tl.lanes) {
        const events = jfrEvents(l);
        const other = events.filter((e) => {
          const query = toQuery({ ...base, lane: l.lane, params: tl.params, ev: e.id, t: seekTarget(e, tl) });
          const opened = parseConfig(new URLSearchParams(query), known);
          expect(opened.params).toEqual(tl.params);
          return (chosenEvent(opened.ev, events, tl, opened.t) ?? latestAt(events, toSim(opened.t, tl).simMs)) !== e;
        });
        expect(other.map((e) => e.id), l.lane).toEqual([]);
      }
    });

  it('chosenEvent: only an event of the lane, and only at its own instant', () => {
    const tl = sim();
    const events = jfrEvents(lane(tl, 'traditional'));
    const at = seekTarget(events[147], tl);
    expect(chosenEvent(147, events, tl, at)).toBe(events[147]);
    expect(chosenEvent(147, events, tl, at + 0.4)).toBeNull();
    expect(chosenEvent(147, events, tl, at + 1)).toBeNull();
    expect(chosenEvent(148, events, tl, at)).toBeNull();
    expect(chosenEvent(events.length, events, tl, at)).toBeNull();
    expect(chosenEvent(null, events, tl, at)).toBeNull();
  });

  it('latestAt: the last one started, ties to the later, and none before the first', () => {
    const ev = [10, 20, 20, 30].map((start, id): JfrEvent => ({ id, row: 'gc', name: 'jdk.GCPhasePause', start, end: start, track: 0 }));
    expect([0, 9.9, 10, 19, 20, 29.9999999999, 1e9].map((t) => latestAt(ev, t)?.id ?? null)).toEqual([null, null, 0, 0, 2, 3, 3]);
    expect(latestAt([], 5)).toBeNull();
  });

  it('seekTarget stays inside the story for an event past the end of the run', () => {
    const tl = sim({ gc: 'g1', load: 100000, ramGb: 4 });
    const past = jfrEvents(lane(tl, 'traditional')).filter((e) => e.start > tl.runEndMs);
    expect(past.length).toBeGreaterThan(0);
    for (const e of past) expect(seekTarget(e, tl)).toBe(STORY_TOTAL_MS);
  });

  it('blockOf sends each kind of event to the block that explains it', () => {
    const of = (r: JfrEvent['row']) => blockOf({ id: 0, row: r, name: 'jdk.ClassLoad', start: 0, end: 0, track: 0 });
    expect((['stopped', 'gc', 'concurrent', 'c1', 'c2', 'deopt', 'classes'] as const).map(of))
      .toEqual(['cpu', 'memory', 'memory', 'engine', 'engine', 'engine', 'classloading']);
  });
});

describe('selection and detail', () => {
  afterEach(() => vi.restoreAllMocks());

  it('clicking a mark pauses, seeks and shows the event', async () => {
    const { container, getByTestId, ctx } = at(47_000);
    ctx.clock.play();
    await tick();
    expect(text(getByTestId('timeline-detail'))).toContain('jdk.Compilation');
    box(1000);
    await fireEvent.click(plot(container, 'deopt'), { clientX: 1, clientY: 8 });
    const deopt = jfrEvents(lane(ctx.timeline, 'traditional')).find((e) => e.row === 'deopt')!;
    expect(ctx.clock.playing).toBe(false);
    expect(ctx.clock.storyMs).toBe(seekTarget(deopt, ctx.timeline));
    expect(text(getByTestId('timeline-detail'))).toContain('jdk.Deoptimization');
    expect(selectedMarks(container)).toHaveLength(1);
  });

  /** Query of the link in the share dialog opened over the view. */
  function sharedQuery(ctx: ReturnType<typeof jvContext>['ctx']): URLSearchParams {
    const { getByLabelText, unmount } = render(ShareDialog, { props: { onClose: () => {} }, context: new Map([['jv', ctx]]) });
    const query = new URL((getByLabelText('Link para esta visão') as HTMLTextAreaElement).value).searchParams;
    unmount();
    return query;
  }

  it('the shared link opens on the clicked event, even when others start with it', async () => {
    const { container, getByTestId, ctx, unmount } = at(2_000, { mode: 'timeline' }, { cores: 32 });
    const events = jfrEvents(lane(ctx.timeline, 'traditional'));
    const tied = events.find((e) => e.row === 'c1' && events[e.id + 1]?.start === e.start && e.track === 0)!;
    box(10_000, 40);
    await fireEvent.click(plot(container, 'c1'), { clientX: tied.start + 1, clientY: 1 });
    const shown = text(getByTestId('timeline-detail'));
    expect(getByTestId('timeline-detail').dataset.event).toBe(String(tied.id));
    const query = sharedQuery(ctx);
    expect(query.get('ev')).toBe(String(tied.id));
    unmount();
    const opened = mk(parseConfig(query, Object.keys(SCENARIOS)));
    expect(opened.getByTestId('timeline-detail').dataset.event).toBe(String(tied.id));
    expect(text(opened.getByTestId('timeline-detail'))).toBe(shown);
    expect(selectedMarks(opened.container)).toHaveLength(1);
  });

  it('an ev that is out of range or of another instant is ignored', () => {
    for (const ev of [9999, 3]) {
      const { container, getByTestId, unmount } = mk({ lane: 'traditional', t: 21600, ev });
      expect(getByTestId('timeline-detail').dataset.event).toBe('147');
      expect(selectedMarks(container)).toHaveLength(0);
      unmount();
    }
  });

  it('the share dialog leaves out an event the clock, the lane or the mode has left', async () => {
    const { getByRole, ctx } = at(42_300, { mode: 'timeline' });
    await fireEvent.click(getByRole('button', { name: /anterior/ }));
    const { ev } = ctx.config;
    expect(sharedQuery(ctx).get('ev')).toBe(String(ev));
    ctx.config.lane = 'native';
    expect(sharedQuery(ctx).has('ev')).toBe(false);
    ctx.config.lane = 'traditional';
    ctx.config.mode = 'map';
    expect(sharedQuery(ctx).has('ev')).toBe(false);
    ctx.config.mode = 'timeline';
    ctx.clock.seek(ctx.clock.storyMs + 0.3);       // playback moved on, by less than the link's resolution
    expect(ctx.config.ev).toBe(ev);
    expect(sharedQuery(ctx).has('ev')).toBe(false);
  });

  it('the deopt detail names the JFR event, the method, the reason and its caption', async () => {
    // t=21.6 is run ms ~40,050: the class_check deopt
    const { getByTestId, ctx } = mk({ mode: 'timeline', lane: 'traditional', t: 21600 });
    const detail = () => text(getByTestId('timeline-detail'));
    for (const s of ['jdk.Deoptimization', 'PriceCalculator.total', 'class_check', 'Chegou um DiscountedItem', '40,000 s', 'Descarte de código (deopt)']) {
      expect(detail()).toContain(s);
    }
    ctx.config.lang = 'en';
    await tick();
    for (const s of ['Code discarded (deopt)', '40.000 s', 'A DiscountedItem arrived']) expect(detail()).toContain(s);
  });

  it('a pause splits into arrival and GC; a compilation splits into queue and compile time', async () => {
    const { getByTestId, getByRole, ctx } = at(42_300);
    const detail = () => text(getByTestId('timeline-detail'));
    expect(detail()).toContain('jdk.GCPhasePause');
    expect(detail()).toContain('Parada de 9,7 ms = 0,2 ms chegando + 9,5 ms de GC');
    expect(detail()).toContain('129,7 MB liberados');
    expect(detail()).toContain('Threads de GC: 4');
    expect(detail()).not.toContain('mede só a chegada');
    await fireEvent.click(getByRole('button', { name: /anterior/ }));
    expect(detail()).toContain('jdk.SafepointBegin');
    expect(detail()).toContain('Parada de 9,7 ms = 0,2 ms chegando + 9,5 ms de GC');
    expect(detail()).toContain('No JFR, este evento mede só a chegada das threads.');
    expect(detail()).toContain('O mapa mostra só uma amostra das pausas.');
    ctx.config.lang = 'en';
    await tick();
    expect(detail()).toContain('Stopped for 9.7 ms = 0.2 ms arriving + 9.5 ms of GC');
    expect(detail()).toContain('In JFR, this event measures only the arrival of the threads.');
    expect(detail()).toContain('The map shows only a sample of the pauses.');

    ctx.clock.seek(toStory('run', 2_110, ctx.timeline));       // the first anonymous method: queued at 2,000, compiled from 2,100
    await tick();
    expect(detail()).toContain('100 ms queued + 50 ms compiling');
    expect(detail()).toContain('tier 3');
    expect(detail()).not.toContain('jdk.CompilerInlining');
    expect(detail()).not.toContain('The map shows only');
    ctx.clock.seek(toStory('run', 45_300, ctx.timeline));      // C2, which did not wait
    ctx.config.lang = 'pt';
    await tick();
    expect(detail()).toContain('0 ms na fila + 400 ms compilando');
    expect(detail()).toContain('tier 4');
    expect(detail()).toContain('Métodos embutidos: Item.price');
    expect(detail()).toContain('o JFR só grava o inlining se você ligar jdk.CompilerInlining');
  });

  it('a stall, a concurrent cycle and a class load have their own data', async () => {
    const { tl, t } = timelineWithStall();
    const { getByTestId, ctx } = withTimeline(tl, t);
    const detail = () => text(getByTestId('timeline-detail'));
    expect(detail()).toContain('jdk.ZAllocationStall');
    expect(detail()).toContain('Duração: 300 ms');
    expect(detail()).toContain('No JFR há um evento por thread que esperou; aqui é um por parada.');
    const cycle = jfrEvents(lane(tl, 'traditional')).find((e) => e.row === 'concurrent')!;
    // its safepoint starts at the same instant: walk back to it
    ctx.clock.seek(seekTarget(cycle, tl));
    await tick();
    for (let i = 0; i < 3 && !detail().includes('jdk.GCPhaseConcurrent'); i++) {
      await fireEvent.click(getByTestId('timeline-detail').querySelector('button')!);
    }
    expect(detail()).toContain('jdk.GCPhaseConcurrent');
    expect(detail()).toContain('Ciclo: young');
    const load = mk({ lane: 'traditional', t: Math.ceil(toStory('run', 41, tl)) });
    expect(text(load.container.querySelector<HTMLElement>('[data-testid="timeline-detail"]')!)).toMatch(/jdk\.ClassLoad.*java\.lang\.Object.*bootstrap/);
  });

  it('says why an event is left out', async () => {
    const { getByTestId, ctx } = at(45_300, { rec: 'default' });
    const detail = () => text(getByTestId('timeline-detail'));
    expect(detail()).toContain('não gravado: levou 400 ms, e o limite é 1.000 ms');
    ctx.config.lang = 'en';
    await tick();
    expect(detail()).toContain('not recorded: it took 400 ms, and the limit is 1,000 ms');
    ctx.config.rec = 'profile';
    await tick();
    expect(detail()).not.toContain('not recorded');
    ctx.clock.seek(toStory('run', 500, ctx.timeline));
    await tick();
    expect(detail()).toContain('not recorded: the event is off in this configuration');
    ctx.config.lang = 'pt';
    await tick();
    expect(detail()).toContain('não gravado: evento desligado nesta configuração');
  });

  it('the detail of a compilation names its compiler thread as the map does', () => {
    const tl = sim({ cores: 16 });
    const e = jfrEvents(lane(tl, 'traditional')).find((x) => x.row === 'c2' && x.track === 5)!;
    const { getByTestId } = mk({ lane: 'traditional', params: tl.params, t: seekTarget(e, tl), ev: e.id });
    expect(text(getByTestId('timeline-detail'))).toContain('C2 CompilerThread5');
  });

  it('a duration just under the limit does not read the same as it', () => {
    const tl = sim({ cores: 2, load: 1990 });
    const e = jfrEvents(lane(tl, 'traditional')).find((x) => x.compilation && Math.abs(x.end - x.start - 99.75) < 1e-6)!;
    const { getByTestId, ctx } = mk({ lane: 'traditional', params: tl.params, rec: 'profile', t: seekTarget(e, tl), ev: e.id });
    expect(text(getByTestId('timeline-detail'))).toMatch(/não gravado: levou 99,[78] ms, e o limite é 100 ms/);
    expect(ctx.config.ev).toBe(e.id);
  });

  it('a ZGC pause has its own caption: the app is stopped', async () => {
    const tl = sim({ gc: 'zgc' });
    const events = jfrEvents(lane(tl, 'traditional'));
    const pause = events.find((e) => e.name === 'jdk.GCPhasePause')!;
    const { getByTestId, ctx } = mk({ lane: 'traditional', params: tl.params, t: seekTarget(pause, tl), ev: pause.id });
    const detail = () => text(getByTestId('timeline-detail'));
    expect(detail()).toContain('Pausa curta do ZGC, com a app parada. O trabalho pesado do ciclo roda ao mesmo tempo que a app. A duração é ilustrativa.');
    expect(detail()).not.toContain('Trabalho concorrente do GC, com a app rodando');
    ctx.config.lang = 'en';
    await tick();
    expect(detail()).toContain('Short ZGC pause, with the app stopped. The heavy work of the cycle runs alongside the app. The duration is illustrative.');
    const cycle = events.find((e) => e.name === 'jdk.GCPhaseConcurrent')!;
    ctx.clock.seek(seekTarget(cycle, tl));
    ctx.config.ev = cycle.id;
    await tick();
    expect(detail()).toContain('Concurrent GC work while the app keeps running');
  });

  it('a run without events says so, instead of "yet"', async () => {
    const { getByTestId, ctx } = at(60_000, { lane: 'native' }, { load: 1 });
    const detail = () => text(getByTestId('timeline-detail'));
    expect(detail()).toContain('Nenhum evento nesta execução.');
    expect(detail()).not.toContain('ainda');
    ctx.config.lang = 'en';
    await tick();
    expect(detail()).toContain('No events in this run.');
  });

  it('previous and next walk every event and stop at the ends', async () => {
    const { container, getByTestId, getByRole, ctx } = mk({ lane: 'traditional', t: STORY_TOTAL_MS });
    const events = jfrEvents(lane(ctx.timeline, 'traditional'));
    const prev = getByRole('button', { name: /anterior/ }) as HTMLButtonElement;
    const next = getByRole('button', { name: /próximo/ }) as HTMLButtonElement;
    const id = () => Number(getByTestId('timeline-detail').dataset.event);
    expect([id(), prev.disabled, next.disabled]).toEqual([173, false, true]);
    const seen = [id()];
    while (!prev.disabled && seen.length <= events.length) {
      await fireEvent.click(prev);
      seen.push(id());
      expect(ctx.clock.storyMs).toBe(seekTarget(events[id()], ctx.timeline));
      expect(selectedMarks(container), String(id())).toHaveLength(1);
    }
    expect(seen).toEqual(events.map((e) => e.id).reverse());
    await fireEvent.click(next);
    expect([id(), prev.disabled]).toEqual([1, false]);
  });

  it('before the first event there is none yet, and next goes to the first', async () => {
    const { getByTestId, getByRole, ctx } = mk({ lane: 'traditional', t: 0 });
    const detail = () => text(getByTestId('timeline-detail'));
    expect(detail()).toContain('Nenhum evento ainda.');
    expect((getByRole('button', { name: /anterior/ }) as HTMLButtonElement).disabled).toBe(true);
    ctx.clock.seek(STORY_BUILD_MS);
    await tick();
    expect(detail()).toContain('Nenhum evento ainda.');
    await fireEvent.click(getByRole('button', { name: /próximo/ }));
    expect(detail()).toContain('java.lang.Object');
    expect(ctx.state.phase).toBe('run');
  });

  it('changing the lane or a setting drops the selection (Review Focus 4)', async () => {
    const changes: ((ctx: ReturnType<typeof jvContext>['ctx']) => void)[] = [
      (ctx) => { ctx.config.lane = 'native'; },
      (ctx) => { ctx.config.params.tieredStopAtLevel = 1; },
    ];
    for (const change of changes) {
      const { container, getByTestId, ctx, unmount } = at(47_000);
      box(1000);
      await fireEvent.click(plot(container, 'c2'), { clientX: 540, clientY: 4 });
      expect(selectedMarks(container)).toHaveLength(1);
      change(ctx);
      await tick();
      expect(selectedMarks(container)).toHaveLength(0);
      const latest = latestAt(jfrEvents(lane(ctx.timeline, ctx.config.lane)), ctx.state.simMs)!;
      expect(getByTestId('timeline-detail').dataset.event).toBe(String(latest.id));
      expect(text(getByTestId('timeline-detail'))).toContain(latest.name);
      vi.restoreAllMocks();
      unmount();
    }
  });

  it('a selection holds only in its lane and at its instant, and is there again on return', async () => {
    const { container, ctx } = at(47_000);
    box(1000);
    await fireEvent.click(plot(container, 'c2'), { clientX: 540, clientY: 4 });
    const target = ctx.clock.storyMs;
    const steps: [() => void, number][] = [
      [() => { ctx.config.lane = 'native'; }, 0], [() => { ctx.config.lane = 'traditional'; }, 1],
      [() => ctx.clock.seek(target + 100), 0], [() => ctx.clock.seek(target), 1],
    ];
    for (const [go, n] of steps) {
      go();
      await tick();
      expect(selectedMarks(container)).toHaveLength(n);
    }
  });

  it('playing on leaves the selection; the recording and the window keep it', async () => {
    const { container, getByTestId, ctx } = at(47_000);
    box(1000);
    await fireEvent.click(plot(container, 'c2'), { clientX: 540, clientY: 4 });
    const id = getByTestId('timeline-detail').dataset.event;
    ctx.config.rec = 'default';
    ctx.config.win = 2;
    await tick();
    expect(selectedMarks(container)).toHaveLength(1);
    expect(getByTestId('timeline-detail').dataset.event).toBe(id);
    ctx.clock.play();
    ctx.clock.tick(16);
    await tick();
    expect(selectedMarks(container)).toHaveLength(0);
    ctx.clock.pause();
  });

  it('a selected event at the edge of a page keeps its page, with the cursor clamped to it', async () => {
    const tl = sim();
    const edge: TimelineEvent = { lane: 'traditional', phase: 'run', t: 49_999.95, kind: 'jit.deopt', block: 'engine', data: { method: 'Item.price', tier: 0, reason: 'class_check' } };
    const { container, getByTestId, ctx } = withTimeline(withEvents(tl, 'traditional', [edge]), 47_000);
    box(1000);
    await fireEvent.click(plot(container, 'deopt'), { clientX: 999, clientY: 8 });
    expect(ctx.state.simMs).toBeGreaterThan(50_000);
    expect(getByTestId('timeline-ticks').textContent).toMatch(/40 s.*45 s.*50 s/);
    expect(getByTestId('timeline-cursor').style.left).toBe('100%');
    expect(selectedMarks(row(container, 'deopt'))).toHaveLength(1);
  });

  it('the map button opens the event\'s block at the same instant', async () => {
    const { getByRole, ctx } = at(42_300);
    const before = ctx.clock.storyMs;
    await fireEvent.click(getByRole('button', { name: 'Ver no mapa' }));
    expect([ctx.config.mode, ctx.config.lane, ctx.config.zoom]).toEqual(['map', 'traditional', 'memory']);
    expect(ctx.clock.storyMs).toBe(before);
  });

  it('says that the selected mark holds several events, and next walks them', async () => {
    const { container, getByTestId, getByRole, ctx } = at(75_000, { win: 30 }, { cores: 32, load: 100000 });
    expect(text(getByTestId('timeline-detail'))).not.toMatch(/ de \d+ aqui/);
    const group = marks(row(container, 'stopped')).find((m) => Number(m.dataset.count) > 1)!;
    const n = group.dataset.count;
    box(1000);
    await fireEvent.click(plot(container, 'stopped'), { clientX: parseFloat(group.style.getPropertyValue('--x')) * 10, clientY: 8 });
    expect(text(getByTestId('timeline-detail'))).toContain(`1 de ${n} aqui`);
    ctx.config.lang = 'en';
    await tick();
    expect(text(getByTestId('timeline-detail'))).toContain(`1 of ${n} here`);
    for (let i = 0; i < 10 && !text(getByTestId('timeline-detail')).includes(`2 of ${n} here`); i++) {
      await fireEvent.click(getByRole('button', { name: /next/ }));
    }
    expect(text(getByTestId('timeline-detail'))).toContain(`2 of ${n} here`);
  });
});

describe('marks that hold or cover others', () => {
  afterEach(() => vi.restoreAllMocks());

  function events(list: Partial<JfrEvent>[], over: Parameters<typeof jvContext>[0] = {}) {
    const { context } = jvContext({ lane: 'traditional', t: 20_000, ...over });
    const onSelect = vi.fn();
    const all = list.map((e, id): JfrEvent => ({ id, row: 'gc', name: 'jdk.GCPhasePause', start: 0, end: e.start ?? 0, track: 0, ...e }));
    const { container } = render(EventWindow, { props: { events: all, page: { from: 0, to: 10_000 }, selected: null, onSelect }, context });
    return { container, onSelect };
  }

  it('a group whose count does not fit has a sign of its own', () => {
    const { container } = events([{ start: 1000 }, { start: 1001 }, { start: 1060 }, { start: 5000 }, { start: 5001 }]);
    const at = (m: HTMLElement) => parseFloat(m.style.getPropertyValue('--x'));
    const [tight, single, free] = marks(container).sort((a, b) => at(a) - at(b));
    expect([tight, single, free].map((m) => m.classList.contains('packed'))).toEqual([true, false, false]);
    expect([tight, single, free].map((m) => text(m))).toEqual(['', '', '×2']);
  });

  it('the count of a group follows the language', () => {
    const many = Array.from({ length: 1200 }, (_, i) => ({ start: 5000 + i / 100 }));
    expect(text(marks(events(many).container)[0])).toBe('×1.200');
    expect(text(marks(events(many, { lang: 'en' }).container)[0])).toBe('×1,200');
  });

  /** A recorded stall around a safepoint that `default` leaves out. */
  const COVERED: Partial<JfrEvent>[] = [
    { row: 'stopped', name: 'jdk.ZAllocationStall', start: 4000, end: 8000 },
    { row: 'stopped', name: 'jdk.SafepointBegin', start: 5000, end: 5000.1, stopEnd: 7000 },
  ];

  it('a recorded mark is painted after an overlapping left-out one, and takes the click', async () => {
    const { container, onSelect } = events(COVERED, { rec: 'default' });
    expect(marks(container).map((m) => m.dataset.recorded)).toEqual(['false', 'true']);
    box(1000);
    await fireEvent.click(plot(container, 'stopped'), { clientX: 600, clientY: 8 });
    expect(onSelect.mock.calls).toEqual([[0]]);
  });

  it('a click on the drawn width of a tiny mark picks it, not a neighbour', async () => {
    // both without a length: the first is drawn over 100..103 px, the second from 104.5 px
    const { container, onSelect } = events([{ start: 1000 }, { start: 1045 }]);
    box(1000);
    await fireEvent.click(plot(container, 'gc'), { clientX: 102.9, clientY: 8 });
    expect(onSelect.mock.calls).toEqual([[0]]);
  });
});

describe('Overview', () => {
  afterEach(() => vi.restoreAllMocks());
  const X = (ms: number, tl: Timeline) => ((toStory('run', ms, tl) - STORY_BUILD_MS) / (STORY_TOTAL_MS - STORY_BUILD_MS)) * 1000;

  it('the overview marks the page and seeks on click and with the arrow keys', async () => {
    const { getByTestId, ctx } = at(42_000);
    const overview = getByTestId('timeline-overview');
    const page = () => getByTestId('timeline-overview-page').style;
    expect(overview.getAttribute('role')).toBe('slider');
    expect(overview.getAttribute('aria-valuenow')).toBe('42');
    expect(overview.getAttribute('aria-valuemax')).toBe('120');
    expect(overview.getAttribute('aria-valuetext')).toBe('42,0 s');
    expect(parseFloat(page().left)).toBeCloseTo(X(40_000, ctx.timeline) / 10, 3);
    expect(parseFloat(page().width)).toBeCloseTo((X(50_000, ctx.timeline) - X(40_000, ctx.timeline)) / 10, 3);

    box(1000, 60);
    vi.spyOn(Element.prototype, 'setPointerCapture').mockImplementation(() => {});     // jsdom knows no active pointer
    await fireEvent.pointerDown(overview, { clientX: X(75_000, ctx.timeline), button: 0 });
    expect(ctx.state.simMs).toBeCloseTo(75_000, 0);
    expect(parseFloat(page().left)).toBeCloseTo(X(70_000, ctx.timeline) / 10, 3);
    // the startup is stretched: the middle of its stretch is 1.5 s of run
    await fireEvent.pointerMove(overview, { clientX: X(1_500, ctx.timeline) });
    expect(ctx.state.simMs).toBeCloseTo(1_500, 0);
    await fireEvent.pointerUp(overview);
    await fireEvent.pointerMove(overview, { clientX: 900 });
    expect(ctx.state.simMs).toBeCloseTo(1_500, 0);

    const press = async (key: string) => {
      const notPrevented = await fireEvent.keyDown(overview, { key });
      return [Math.round(ctx.state.simMs), notPrevented];
    };
    ctx.clock.seek(toStory('run', 42_000, ctx.timeline));
    expect(await press('ArrowRight')).toEqual([43_000, false]);
    expect(await press('ArrowUp')).toEqual([44_000, false]);
    expect(await press('ArrowLeft')).toEqual([43_000, false]);
    expect(await press('ArrowDown')).toEqual([42_000, false]);
    expect(await press('PageUp')).toEqual([52_000, false]);
    expect(await press('PageDown')).toEqual([42_000, false]);
    expect(await press('End')).toEqual([120_000, false]);
    expect(await press('ArrowRight')).toEqual([120_000, false]);
    expect(await press('Home')).toEqual([0, false]);
    expect(await press('ArrowLeft')).toEqual([0, false]);
    expect(ctx.state.phase).toBe('run');
    expect(await press('a')).toEqual([0, true]);
  });

  it('seeking there drops the selection', async () => {
    const { container, getByTestId } = at(42_000);
    box(1000);
    await fireEvent.click(plot(container, 'deopt'), { clientX: 1, clientY: 8 });
    expect(selectedMarks(container)).toHaveLength(1);
    await fireEvent.keyDown(getByTestId('timeline-overview'), { key: 'ArrowRight' });
    expect(selectedMarks(container)).toHaveLength(0);
  });

  it('a whole second shows the page it starts', async () => {
    // 50 s of run, taken to the story and back, is a hair under 50 s
    const { getByTestId } = at(50_000);
    expect(getByTestId('timeline-ticks').textContent).toMatch(/50 s.*55 s.*60 s/);
  });

  it('draws the lane: curve, pauses, deopt, startup phases and ready; only the cursor and the page follow the clock', async () => {
    const { getByTestId, ctx } = at(42_000);
    const overview = getByTestId('timeline-overview');
    const all = (sel: string) => Array.from(overview.querySelectorAll<HTMLElement>(sel));
    expect(all('polyline')).toHaveLength(1);
    expect(all('[data-testid="overview-gc"]')).toHaveLength(17);
    expect(all('[data-testid="overview-deopt"]').map((d) => parseFloat(d.style.left))).toEqual([expect.closeTo(X(40_000, ctx.timeline) / 10, 3)]);
    expect(all('[data-testid="overview-phase"]').map((p) => p.dataset.kind)).toEqual(['jvm.boot', 'cl.scan', 'reflection', 'di.wire']);
    expect(all('[data-testid="overview-ready"]').map((r) => parseFloat(r.style.left))).toEqual([expect.closeTo(X(1_800, ctx.timeline) / 10, 3)]);
    const fixed = all('polyline, [data-testid="overview-gc"], [data-testid="overview-deopt"]');
    const curve = fixed[0].getAttribute('points');
    ctx.clock.seek(toStory('run', 95_000, ctx.timeline));
    await tick();
    expect(all('polyline, [data-testid="overview-gc"], [data-testid="overview-deopt"]')).toEqual(fixed);
    expect(fixed[0].getAttribute('points')).toBe(curve);
    expect(parseFloat(getByTestId('timeline-overview-cursor').style.left)).toBeCloseTo(X(95_000, ctx.timeline) / 10, 3);
  });

  it('the ready label turns to the left near the right edge, and is gone when the run ends first', () => {
    const ready = (beans: number) => {
      const { container, unmount } = at(60_000, {}, { beans, cores: 1 });
      const el = container.querySelector('[data-testid="overview-ready"]');
      unmount();
      return el && el.classList.contains('flip');
    };
    expect(ready(50)).toBe(false);
    expect(ready(1950)).toBe(true);        // ready at 117.6 s
    expect(ready(2000)).toBeNull();        // at 120.6 s, after the run
  });

  it('during the build it stands at the start of the run', async () => {
    const { getByTestId, queryByTestId, ctx } = mk({ lane: 'traditional', t: 0 });
    const overview = getByTestId('timeline-overview');
    expect(overview.getAttribute('aria-valuenow')).toBe('0');
    expect(queryByTestId('timeline-overview-cursor')).toBeNull();
    await fireEvent.keyDown(overview, { key: 'ArrowRight' });
    expect(ctx.state).toMatchObject({ phase: 'run' });
    expect(ctx.state.simMs).toBeCloseTo(1000, 6);
  });
});
