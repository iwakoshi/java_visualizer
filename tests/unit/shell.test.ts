import { fireEvent, render, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tick } from 'svelte';
import { DEFAULT_PARAMS } from '../../src/embed/params';
import { STORY_BUILD_MS, toStory } from '../../src/engine/timescale';
import { jfrEvents } from '../../src/engine/jfr';
import { simulate } from '../../src/engine/simulate';
import { scenarioFor } from '../../src/scenarios';
import App from '../../src/ui/App.svelte';
import ExplanationPanel from '../../src/ui/panels/ExplanationPanel.svelte';
import SettingsPanel from '../../src/ui/panels/SettingsPanel.svelte';
import { AOT_REJECTED_WARNING } from '../../src/engine/constants';
import { seekTarget } from '../../src/ui/timeline/selection';
import FlagsPanel from '../../src/ui/panels/FlagsPanel.svelte';
import { jvContext } from './helpers/jv.svelte';

/** ResizeObserver stand-in: reports `width` as the observed element's content width. */
let width = 1200;
class FakeResizeObserver {
  constructor(private cb: ResizeObserverCallback) {}
  observe(target: Element) {
    this.cb([{ target, contentRect: { width } } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver);
  }
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  width = 1200;
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
});
afterEach(() => vi.unstubAllGlobals());

const mk = () => render(App, { embed: false, config: { lang: 'pt' } });

describe('UI shell', () => {
  it('the full app links to the config generator in the current language', async () => {
    const { getByRole } = mk();
    expect(getByRole('link', { name: 'Gerar configuração' }).getAttribute('href')).toBe('config.html?lang=pt');
    await fireEvent.click(getByRole('button', { name: 'EN' }));
    expect(getByRole('link', { name: 'Generate config' }).getAttribute('href')).toBe('config.html?lang=en');
  });

  it('the embed has no link to the config generator', () => {
    const { queryByRole } = render(App, { embed: true, config: { lang: 'pt' } });
    expect(queryByRole('link', { name: 'Gerar configuração' })).toBeNull();
  });

  it('wide container shows settings and the main view together', () => {
    const { getByTestId, queryByRole } = mk();
    expect(getByTestId('settings-panel')).toBeTruthy();
    expect(getByTestId('main-view')).toBeTruthy();
    expect(queryByRole('tablist')).toBeNull();
  });

  it('narrow container shows a tablist and only one tab panel', async () => {
    width = 400;
    const { getByRole, getAllByRole, queryByTestId, getByTestId } = mk();
    expect(getByRole('tablist')).toBeTruthy();
    expect(getAllByRole('tabpanel')).toHaveLength(1);
    expect(getByTestId('main-view')).toBeTruthy();
    expect(queryByTestId('settings-panel')).toBeNull();
    const tabs = getAllByRole('tab');
    await fireEvent.click(tabs[1]);
    expect(getAllByRole('tabpanel')).toHaveLength(1);
    expect(queryByTestId('main-view')).toBeNull();
    expect(getByTestId('settings-panel')).toBeTruthy();
  });

  it('takes the first width from the layout, without waiting for the ResizeObserver', () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    const clientWidth = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(760);
    const { getByRole } = mk();
    clientWidth.mockRestore();
    expect(getByRole('tablist')).toBeTruthy();
  });

  it('Run toggles to Pause; Step changes the displayed time', async () => {
    const { getByRole, getByTestId } = mk();
    await fireEvent.click(getByRole('button', { name: 'Executar' }));
    expect(getByRole('button', { name: 'Pausar' })).toBeTruthy();
    await fireEvent.click(getByRole('button', { name: 'Pausar' }));
    const before = getByTestId('clock-time').textContent;
    await fireEvent.click(getByRole('button', { name: 'Passo' }));
    expect(getByTestId('clock-time').textContent).not.toBe(before);
    expect(getByRole('button', { name: 'Executar' })).toBeTruthy();
  });

  it('changing cores from 4 to 8 shows CICompilerCount 4 in the flags panel', async () => {
    const { getByLabelText, getByTestId } = mk();
    const flags = getByTestId('flags-panel');
    expect(within(flags).getByTestId('flag-CICompilerCount').textContent).toContain('-XX:CICompilerCount=3');
    await fireEvent.input(getByLabelText('Núcleos de CPU'), { target: { value: '8' } });
    await fireEvent.change(getByLabelText('Núcleos de CPU'));
    expect(within(flags).getByTestId('flag-CICompilerCount').textContent).toContain('-XX:CICompilerCount=4');
  });

  it('dragging a slider updates its displayed value live but re-simulates only on release (change)', async () => {
    const { getByLabelText, getByTestId } = mk();
    const flags = getByTestId('flags-panel');
    for (const [label, value] of [['Núcleos de CPU', '8'], ['Classes/beans da app', '500']] as const) {
      const slider = getByLabelText(label) as HTMLInputElement;
      await fireEvent.input(slider, { target: { value } });
      expect(slider.parentElement!.querySelector('output')!.textContent).toBe(value);
    }
    expect(within(flags).getByTestId('flag-CICompilerCount').textContent).toContain('-XX:CICompilerCount=3');
    await fireEvent.change(getByLabelText('Núcleos de CPU'));
    expect(within(flags).getByTestId('flag-CICompilerCount').textContent).toContain('-XX:CICompilerCount=4');
    expect((getByLabelText('Núcleos de CPU') as HTMLInputElement).parentElement!.querySelector('output')!.textContent).toBe('8');
  });

  it('switching to EN translates the traditional lane title', async () => {
    // The lane name appears in several places (settings, compare rows, lane toggles).
    const { getByRole, getAllByText, queryAllByText } = mk();
    expect(getAllByText('Framework tradicional (reflection em runtime)').length).toBeGreaterThan(0);
    await fireEvent.click(getByRole('button', { name: 'EN' }));
    expect(getAllByText('Traditional framework (runtime reflection)').length).toBeGreaterThan(0);
    expect(queryAllByText('Framework tradicional (reflection em runtime)')).toHaveLength(0);
    expect(document.documentElement.lang).toBe('en');
  });

  it('shows the disclaimer and model version', () => {
    // Footer and compare legend both carry the disclaimer.
    const { getByText, getAllByText } = mk();
    expect(getAllByText(/valores ilustrativos, não benchmark/).length).toBeGreaterThan(0);
    expect(getByText(/modelo: JDK 25/)).toBeTruthy();
  });

  it('the third mode button opens the timeline', async () => {
    const { getByTestId } = mk();
    const buttons = within(getByTestId('mode-toggle')).getAllByRole('button');
    expect(buttons.map((b) => b.textContent!.trim())).toEqual(['Mapa', 'Comparar', 'Linha do tempo']);
    await fireEvent.click(buttons[2]);
    expect(buttons[2].getAttribute('aria-pressed')).toBe('true');
    expect(getByTestId('main-view').getAttribute('data-mode')).toBe('timeline');
    expect(getByTestId('timeline-view')).toBeTruthy();
  });

  it('the main tab label follows the mode', async () => {
    width = 400;
    const { getByTestId, getAllByRole } = mk();
    for (const label of ['Mapa', 'Comparar', 'Linha do tempo']) {
      await fireEvent.click(within(getByTestId('mode-toggle')).getByRole('button', { name: label }));
      expect(getAllByRole('tab')[0].textContent!.trim()).toBe(label);
    }
  });

  it('in the timeline, Step goes through the marks of the lane in focus, one instant at a time', async () => {
    const tl = simulate(scenarioFor('orders', 2), DEFAULT_PARAMS);
    for (const lane of ['traditional', 'native'] as const) {
      const starts = [...new Set(jfrEvents(tl.lanes.find((l) => l.lane === lane)!).map((e) => seekTarget(e, tl)))].slice(0, 30);
      const { getByRole, getByTestId, unmount } = render(App, { embed: false, config: { lang: 'pt', mode: 'timeline', lane, t: STORY_BUILD_MS } });
      const seen: number[] = [];
      for (let i = 0; i < starts.length; i++) {
        await fireEvent.click(getByRole('button', { name: 'Passo' }));
        seen.push(Number(getByTestId('clock-time').getAttribute('data-story-ms')));
      }
      expect(seen, lane).toEqual(starts);
      unmount();
    }
  });

  it('in the timeline, Step leaves an event that a link opened a float error before', async () => {
    const tl = simulate(scenarioFor('orders', 2), DEFAULT_PARAMS);
    const [first, second] = jfrEvents(tl.lanes.find((l) => l.lane === 'traditional')!).map((e) => seekTarget(e, tl));
    const { getByRole, getByTestId } = render(App, { embed: false, config: { lang: 'pt', mode: 'timeline', lane: 'traditional', t: first - 2e-12 } });
    await fireEvent.click(getByRole('button', { name: 'Passo' }));
    expect(getByTestId('clock-time').getAttribute('data-story-ms')).toBe(String(second));
  });

  it('View menu hides and restores the Flags panel', async () => {
    const { getByRole, getByTestId, queryByTestId } = mk();
    await fireEvent.click(getByRole('button', { name: 'Visão' }));
    const flagsToggle = getByRole('menuitemcheckbox', { name: 'Flags efetivas' });
    await fireEvent.click(flagsToggle);
    expect(queryByTestId('flags-panel')).toBeNull();
    await fireEvent.click(flagsToggle);
    expect(getByTestId('flags-panel')).toBeTruthy();
  });

  it('View menu survives a focusout without relatedTarget (Safari/Firefox click) and closes on outside pointerdown', async () => {
    const { getByRole, queryByRole, queryByTestId, getByTestId } = mk();
    const viewBtn = getByRole('button', { name: 'Visão' });
    await fireEvent.click(viewBtn);
    const item = getByRole('menuitemcheckbox', { name: 'Flags efetivas' });
    // Safari/Firefox do not focus a button on click: the focused View button blurs with relatedTarget null.
    await fireEvent.focusOut(viewBtn, { relatedTarget: null });
    expect(queryByRole('menu')).toBeTruthy();
    await fireEvent.click(item);
    expect(queryByTestId('flags-panel')).toBeNull();
    await fireEvent.pointerDown(getByTestId('main-view'));
    expect(queryByRole('menu')).toBeNull();
  });

  it('explanation shows the caption of the latest event of the lane in focus', async () => {
    const { getByRole, getByTestId } = mk();
    await fireEvent.click(getByRole('button', { name: 'Passo' }));
    const panel = getByTestId('explanation-panel');
    expect(within(panel).getByRole('link').getAttribute('href')).toMatch(/^https:\/\//);
  });

  it('changing a setting keeps the story time', async () => {
    const { getByRole, getByTestId, getByLabelText } = mk();
    await fireEvent.click(getByRole('button', { name: 'Passo' }));
    await fireEvent.click(getByRole('button', { name: 'Passo' }));
    const before = getByTestId('clock-time').getAttribute('data-story-ms');
    expect(before).not.toBe('0');
    await fireEvent.input(getByLabelText('Núcleos de CPU'), { target: { value: '8' } });
    await fireEvent.change(getByLabelText('Núcleos de CPU'));
    expect(getByTestId('clock-time').getAttribute('data-story-ms')).toBe(before);
  });
});

describe('ExplanationPanel', () => {
  it('on the native lane, the run starts with the native-executable caption, not the JVM boot one', async () => {
    const { ctx, context } = jvContext({ lane: 'native', lang: 'pt' });
    const { getByTestId } = render(ExplanationPanel, { context });
    ctx.clock.seek(toStory('run', 0, ctx.timeline) + 1);
    await tick();
    const text = getByTestId('explanation-panel').textContent ?? '';
    expect(text).toContain('native.boot');
    expect(text).toContain('executável nativo');
    expect(text).not.toContain('A JVM inicializa');
  });
});

describe('ExplanationPanel AOT cache captions', () => {
  const captionAt = async (over: Parameters<typeof jvContext>[0], kind: string, pick: 'first' | 'last' = 'first') => {
    const { ctx, context } = jvContext({ lang: 'en', ...over });
    const { container } = render(ExplanationPanel, { context });
    const lane = ctx.timeline.lanes.find((l) => l.lane === ctx.config.lane)!;
    const evs = lane.events.filter((e) => e.kind === kind);
    ctx.clock.seek(toStory('run', evs[pick === 'first' ? 0 : evs.length - 1].t, ctx.timeline) + 1);
    await tick();
    return container.textContent ?? '';
  };

  it('a class loaded from the cache shows the cache caption, the traditional lane the generic one', async () => {
    const cached = await captionAt({ lane: 'traditional-aot' }, 'cl.load');
    expect(cached).toContain('already loaded and linked from the AOT cache');
    expect(cached).not.toContain('finds the .class');
    const plain = await captionAt({ lane: 'traditional' }, 'cl.load');
    expect(plain).toContain('finds the .class');
    expect(plain).not.toContain('from the AOT cache');
  });

  it('shows the aot.rejected caption at the start of the run when the cache is rejected', async () => {
    const { ctx, context } = jvContext({ lang: 'en', lane: 'traditional-aot', params: { ...DEFAULT_PARAMS, aotCache: 'rejected' } });
    const { getByTestId } = render(ExplanationPanel, { context });
    ctx.clock.seek(toStory('run', 0, ctx.timeline) + 1);
    await tick();
    expect(ctx.state.lanes['traditional-aot'].lastEvents.at(-1)!.kind).toBe('aot.rejected');
    expect(getByTestId('explanation-panel').textContent).toContain('carries on without the cache');
  });
});

describe('FlagsPanel', () => {
  const flagsOf = (over: Parameters<typeof jvContext>[0]) => {
    const { context } = jvContext({ lang: 'pt', ...over });
    return render(FlagsPanel, { context });
  };

  it('the cpu zoom shows the CICompilerCount rule next to ActiveProcessorCount', () => {
    const { getByTestId, queryByTestId } = flagsOf({ mode: 'map', zoom: 'cpu', params: { ...DEFAULT_PARAMS, cores: 8 } });
    expect(getByTestId('flag-ActiveProcessorCount')).toBeTruthy();
    const ci = getByTestId('flag-CICompilerCount');
    expect(ci.textContent).toContain('-XX:CICompilerCount=4');
    expect(ci.textContent).toContain('Com 8 CPU(s)');
    expect(queryByTestId('flag-TieredCompilation')).toBeNull();
    expect(queryByTestId('flag-ParallelGCThreads')).toBeNull();
  });

  it('on the native lane, JIT flags are marked as not applicable', () => {
    const { getByTestId } = flagsOf({ lane: 'native' });
    for (const f of ['CICompilerCount', 'TieredCompilation', 'TieredStopAtLevel']) {
      const li = getByTestId(`flag-${f}`);
      expect(li.dataset.na, f).toBe('true');
      expect(li.textContent, f).toContain('não se aplica (native)');
    }
    expect(getByTestId('flag-ActiveProcessorCount').dataset.na).toBe('false');
    expect(getByTestId('flag-ActiveProcessorCount').textContent).not.toContain('não se aplica');
  });

  it('on JVM lanes, JIT flags apply', () => {
    const { getByTestId } = flagsOf({ lane: 'quarkus-jvm' });
    expect(getByTestId('flag-CICompilerCount').dataset.na).toBe('false');
  });

  it('traditional-aot with the cache rejected shows -XX:+UseZGC and the exact JVM warning', () => {
    const { getByTestId } = flagsOf({ lane: 'traditional-aot', params: { ...DEFAULT_PARAMS, aotCache: 'rejected' } });
    const block = getByTestId('flags-aot-rejected');
    expect(block.textContent).toContain('-XX:+UseZGC');
    expect(block.textContent).toContain(AOT_REJECTED_WARNING);
    expect(getByTestId('flag-AOTCache')).toBeTruthy();
    expect(getByTestId('flags-aot-gc-note').textContent).toContain('G1');
  });

  it('no rejected block when the cache is accepted', () => {
    expect(flagsOf({ lane: 'traditional-aot' }).queryByTestId('flags-aot-rejected')).toBeNull();
  });

  it('no rejected block on another lane, where the aot flags are n/a', () => {
    const { queryByTestId, getByTestId } = flagsOf({ lane: 'traditional', params: { ...DEFAULT_PARAMS, aotCache: 'rejected' } });
    expect(queryByTestId('flags-aot-rejected')).toBeNull();
    expect(getByTestId('flag-AOTCache').getAttribute('data-na')).toBe('true');
  });
});

describe('SettingsPanel AOT cache', () => {
  it('the AOT cache select applies on change', async () => {
    const { getByLabelText } = render(SettingsPanel, { context: jvContext({ lang: 'en' }).context });
    const sel = getByLabelText('AOT cache') as HTMLSelectElement;
    expect(sel.value).toBe('accepted');
    await fireEvent.change(sel, { target: { value: 'rejected' } });
    expect(sel.value).toBe('rejected');
  });
  it('writes config.params.aotCache', async () => {
    const { ctx, context } = jvContext({ lang: 'en' });
    const { getByLabelText } = render(SettingsPanel, { context });
    await fireEvent.change(getByLabelText('AOT cache'), { target: { value: 'rejected' } });
    expect(ctx.config.params.aotCache).toBe('rejected');
  });
});

describe('SettingsPanel collector and memory', () => {
  const opts = (sel: HTMLElement) => Array.from((sel as HTMLSelectElement).options).map((o) => o.text);
  it('lists Padrão, Serial, Parallel, G1, ZGC; the default names what it resolves to', () => {
    const { getByLabelText } = render(SettingsPanel, { context: jvContext().context });
    expect(opts(getByLabelText('Coletor de lixo (GC)'))).toEqual(['Padrão (G1)', 'Serial', 'Parallel', 'G1', 'ZGC']);
  });
  it('explains the Serial fallback by CPUs and by memory', () => {
    const one = jvContext({ params: { ...DEFAULT_PARAMS, cores: 1 } });
    const first = render(SettingsPanel, { context: one.context });
    expect(opts(first.getByLabelText('Coletor de lixo (GC)'))[0]).toBe('Padrão (Serial: menos de 2 CPUs)');
    first.unmount();
    const ram = jvContext({ params: { ...DEFAULT_PARAMS, ramGb: 1 } });
    expect(opts(render(SettingsPanel, { context: ram.context }).getByLabelText('Coletor de lixo (GC)'))[0]).toContain('memória');
  });
  it('writes gc and ramGb to the params', async () => {
    const { ctx, context } = jvContext();
    const { getByLabelText } = render(SettingsPanel, { context });
    const mem = getByLabelText('Memória da máquina/container') as HTMLSelectElement;
    expect(Array.from(mem.options).map((o) => o.text)).toEqual(['1 GB', '2 GB', '4 GB', '8 GB', '16 GB']);
    await fireEvent.change(mem, { target: { value: '8' } });
    expect(ctx.config.params.ramGb).toBe(8);
    await fireEvent.change(getByLabelText('Coletor de lixo (GC)'), { target: { value: 'zgc' } });
    expect(ctx.config.params.gc).toBe('zgc');
  });
  it('on the native lane shows a fixed Serial note instead of the select', () => {
    const { queryByLabelText, getByTestId } = render(SettingsPanel, { context: jvContext({ lane: 'native' }).context });
    expect(queryByLabelText('Coletor de lixo (GC)')).toBeNull();
    expect(getByTestId('gc-native-note').textContent).toContain('Serial (native image)');
  });
});

describe('SettingsPanel app threads and wait', () => {
  const WAIT = 'Espera por requisição (banco, rede)';
  const panel = (params: Partial<typeof DEFAULT_PARAMS> = {}) => {
    const { ctx, context } = jvContext({ params: { ...DEFAULT_PARAMS, ...params } });
    const r = render(SettingsPanel, { context });
    const slider = r.getByLabelText(WAIT) as HTMLInputElement;
    return { ...r, ctx, slider, shown: () => slider.parentElement!.querySelector('output')!.textContent };
  };

  it('choosing virtual threads writes params.threads', async () => {
    const { getByLabelText, ctx } = panel();
    const sel = getByLabelText('Threads da app') as HTMLSelectElement;
    expect(sel.value).toBe('platform');
    expect(Array.from(sel.options).map((o) => o.text)).toEqual(['Plataforma', 'Virtuais']);
    await fireEvent.change(sel, { target: { value: 'virtual' } });
    expect(ctx.config.params.threads).toBe('virtual');
  });

  it('the wait slider updates its number while dragging and applies on release', async () => {
    const { slider, shown, ctx } = panel();
    expect(shown()).toBe('0 ms');
    await fireEvent.input(slider, { target: { value: '50' } });
    expect(shown()).toBe('50 ms');
    expect(ctx.config.params.ioMs).toBe(0);
    await fireEvent.change(slider);
    expect(ctx.config.params.ioMs).toBe(50);
    expect(shown()).toBe('50 ms');
  });

  it('the wait slider goes to 200 in steps of 5, and follows a value from the URL that does not fit', () => {
    for (const [ioMs, max, step] of [[0, '200', '5'], [50, '200', '5'], [7, '200', '1'], [437, '437', '1'], [1000, '1000', '1']] as const) {
      const { slider, shown, unmount } = panel({ ioMs });
      expect([slider.max, slider.step, slider.value, shown()], String(ioMs)).toEqual([max, step, String(ioMs), `${ioMs} ms`]);
      unmount();
    }
  });

  it('a wait set elsewhere above the current range moves the slider with it', async () => {
    const { slider, ctx } = panel({ ioMs: 50 });
    ctx.config.params.ioMs = 437;
    await tick();
    expect([slider.max, slider.value]).toEqual(['437', '437']);
  });

  it('hints that virtual threads need a wait, only for virtual threads with none', async () => {
    const { queryByTestId, ctx } = panel();
    expect(queryByTestId('threads-hint')).toBeNull();
    ctx.config.params.threads = 'virtual';
    await tick();
    expect(queryByTestId('threads-hint')!.textContent)
      .toBe('Sem espera, threads virtuais não aumentam a vazão. Aumente a espera para ver a diferença.');
    ctx.config.params.ioMs = 50;
    await tick();
    expect(queryByTestId('threads-hint')).toBeNull();
  });
});

describe('SettingsPanel item types and inlining', () => {
  it('the item types select writes a number to params.itemTypes', async () => {
    const { ctx, context } = jvContext({ lang: 'en' });
    const { getByLabelText } = render(SettingsPanel, { context });
    const sel = getByLabelText('Item types in the orders') as HTMLSelectElement;
    expect(sel.value).toBe('2');
    expect(Array.from(sel.options).map((o) => o.text)).toEqual(['1: Item only', '2: + DiscountedItem', '3: + GiftItem']);
    await fireEvent.change(sel, { target: { value: '3' } });
    expect(ctx.config.params.itemTypes).toBe(3);
  });

  it('unchecking inlining writes params.inlining', async () => {
    const { ctx, context } = jvContext({ lang: 'en' });
    const { getByLabelText } = render(SettingsPanel, { context });
    const box = getByLabelText('Inlining (Inline)') as HTMLInputElement;
    expect(box.checked).toBe(true);
    await fireEvent.click(box);
    expect(ctx.config.params.inlining).toBe(false);
  });

  it('both appear in Portuguese', () => {
    const { getByLabelText } = render(SettingsPanel, { context: jvContext().context });
    const sel = getByLabelText('Tipos de item no pedido') as HTMLSelectElement;
    expect(Array.from(sel.options).map((o) => o.text)).toEqual(['1: só Item', '2: + DiscountedItem', '3: + GiftItem']);
    expect(getByLabelText('Inlining (Inline)')).toBeTruthy();
  });
});
