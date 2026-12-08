import { render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseConfig, queryFromAttributes } from '../../src/embed/params';
import { whenVisible } from '../../src/embed/visibility';
import App from '../../src/ui/App.svelte';
import ShareDialog from '../../src/ui/share/ShareDialog.svelte';
import { jvContext } from './helpers/jv.svelte';

afterEach(() => vi.unstubAllGlobals());

describe('queryFromAttributes', () => {
  const attrs = (o: Record<string, string>) => Object.entries(o).map(([name, value]) => ({ name, value }));

  it('maps lowercased HTML attributes to the URL keys, in any case', () => {
    const q = queryFromAttributes(attrs({ cpulimit: '2', STOPAT: '1', Zoom: 'engine', lang: 'en', id: 'x', class: 'y' }));
    expect(q.get('cpuLimit')).toBe('2');
    expect(q.get('stopAt')).toBe('1');
    expect(q.get('zoom')).toBe('engine');
    expect(q.get('lang')).toBe('en');
    expect([...q.keys()].sort()).toEqual(['cpuLimit', 'lang', 'stopAt', 'zoom']);
    const c = parseConfig(q, ['orders']);
    expect(c.params.containerCpuLimit).toBe(2);
    expect(c.params.tieredStopAtLevel).toBe(1);
  });
});

describe('whenVisible', () => {
  it('fires once, on the first intersecting entry, and disconnects', () => {
    let cb: (e: { isIntersecting: boolean }[]) => void = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal('IntersectionObserver', class { constructor(f: typeof cb) { cb = f; } observe() {} disconnect = disconnect; });
    const go = vi.fn();
    whenVisible(document.createElement('div'), go);
    cb([{ isIntersecting: false }]);
    expect(go).not.toHaveBeenCalled();
    cb([{ isIntersecting: true }]);
    cb([{ isIntersecting: true }]);
    expect(go).toHaveBeenCalledOnce();
    expect(disconnect).toHaveBeenCalled();
  });

  it('starts right away without IntersectionObserver', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const go = vi.fn();
    whenVisible(document.createElement('div'), go);
    expect(go).toHaveBeenCalledOnce();
  });
});

describe('App embed behaviour', () => {
  it('holds autoplay until the gate opens', async () => {
    let open: () => void = () => {};
    const gate = vi.fn((_el: HTMLElement, start: () => void) => { open = start; return () => {}; });
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const { getByRole } = render(App, { embed: true, config: { lang: 'en', autoplay: true }, autoplayGate: gate });
    expect(gate).toHaveBeenCalledOnce();
    expect(getByRole('button', { name: 'Run' })).toBeTruthy();
    open();
    await tick();
    expect(getByRole('button', { name: 'Pause' })).toBeTruthy();
  });

  it('never opens the gate with reduced motion', () => {
    const gate = vi.fn(() => () => {});
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    render(App, { embed: true, config: { lang: 'en', autoplay: true }, autoplayGate: gate });
    expect(gate).not.toHaveBeenCalled();
  });

  it('an explicit undefined in config does not override a default', () => {
    const { getByTestId } = render(App, { embed: true, config: { lang: 'en', mode: undefined } });
    expect(getByTestId('main-view').dataset.mode).toBe('compare');
  });
});

describe('share dialog base URL', () => {
  it('builds snippets from shareBase when given (web component on a third-party page)', () => {
    const { ctx } = jvContext({ lang: 'en' });
    const context = new Map<string, unknown>([['jv', { ...ctx, shareBase: 'https://cdn.example/jv/' }]]);
    const { getByLabelText } = render(ShareDialog, { context, props: { onClose: () => {} } });
    expect((getByLabelText('Link to this view') as HTMLTextAreaElement).value).toMatch(/^https:\/\/cdn\.example\/jv\/embed\.html/);
    expect((getByLabelText('Embed as a web component') as HTMLTextAreaElement).value).toContain('src="https://cdn.example/jv/wc/jvm-visualizer.js"');
  });

  it('the iframe snippet only accepts finite, positive numeric heights', () => {
    const { context } = jvContext({ lang: 'en' });
    const { getByLabelText } = render(ShareDialog, { context, props: { onClose: () => {} } });
    const iframe = (getByLabelText('Embed with an iframe') as HTMLTextAreaElement).value;
    expect(iframe).toContain("typeof e.data.height !== 'number'");
    expect(iframe).toContain('!isFinite(e.data.height)');
    expect(iframe).toContain('e.data.height <= 0');
  });
});
