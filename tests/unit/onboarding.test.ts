import { fireEvent, render } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../src/ui/App.svelte';
import ShareDialog from '../../src/ui/share/ShareDialog.svelte';
import { jvContext } from './helpers/jv.svelte';

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('welcome tour', () => {
  it('shows on first visit, and not again after Pular', async () => {
    const { getByRole, queryByTestId, unmount } = render(App, { embed: false, config: { lang: 'pt' } });
    expect(queryByTestId('tour')).toBeTruthy();
    await fireEvent.click(getByRole('button', { name: 'Pular' }));
    expect(queryByTestId('tour')).toBeNull();
    expect(localStorage.getItem('jv.toured')).toBe('1');
    unmount();
    const again = render(App, { embed: false, config: { lang: 'pt' } });
    expect(again.queryByTestId('tour')).toBeNull();
  });

  it('never shows in embed mode', () => {
    const { queryByTestId } = render(App, { embed: true, config: { lang: 'pt' } });
    expect(queryByTestId('tour')).toBeNull();
  });

  it('walks through the steps and finishes', async () => {
    const { getByRole, queryByTestId } = render(App, { embed: false, config: { lang: 'en' } });
    let guard = 0;
    while (queryByTestId('tour') && guard++ < 10) {
      const next = queryByTestId('tour')!.querySelector('[data-tour-next]') as HTMLElement;
      await fireEvent.click(next);
    }
    expect(queryByTestId('tour')).toBeNull();
    expect(localStorage.getItem('jv.toured')).toBe('1');
    expect(getByRole('button', { name: /share/i })).toBeTruthy();
  });
});

describe('share dialog', () => {
  it('snippets carry the non-default config and omit defaults', () => {
    const { context } = jvContext({ mode: 'map', zoom: 'engine', lang: 'en' });
    const { getByLabelText } = render(ShareDialog, { context, props: { onClose: () => {} } });
    const link = (getByLabelText('Link to this view') as HTMLTextAreaElement).value;
    const iframe = (getByLabelText('Embed with an iframe') as HTMLTextAreaElement).value;
    const wc = (getByLabelText('Embed as a web component') as HTMLTextAreaElement).value;
    for (const s of [link, iframe]) {
      expect(s).toContain('mode=map');
      expect(s).toContain('zoom=engine');
      expect(s).toContain('lang=en');
      expect(s).not.toContain('cores=');
    }
    expect(wc).toContain('mode="map" zoom="engine" lang="en"');
    expect(wc).not.toContain('cores');
    expect(link).toContain('embed.html?');
    expect(iframe).toContain('<iframe src="');
    expect(iframe).toContain('jvm-visualizer:height');
    expect(wc).toContain('wc/jvm-visualizer.js');
    expect(wc).toContain('<jvm-visualizer');
  });

  it('uses the clock time for t, not config.t', () => {
    const { ctx, context } = jvContext({ lang: 'en' });
    ctx.clock.seek(12_500);
    const { getByLabelText } = render(ShareDialog, { context, props: { onClose: () => {} } });
    expect((getByLabelText('Link to this view') as HTMLTextAreaElement).value).toContain('t=12.5');
  });

  it('copies via the clipboard and shows feedback', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const { context } = jvContext({ lang: 'pt' });
    const { getAllByRole, findByText } = render(ShareDialog, { context, props: { onClose: () => {} } });
    await fireEvent.click(getAllByRole('button', { name: 'Copiar' })[0]);
    expect(writeText).toHaveBeenCalledOnce();
    expect(await findByText('Copiado!')).toBeTruthy();
  });

  it('is an accessible modal dialog that closes on Escape', async () => {
    const onClose = vi.fn();
    const { context } = jvContext({ lang: 'en' });
    const { getByRole } = render(ShareDialog, { context, props: { onClose } });
    const dlg = getByRole('dialog');
    expect(dlg.getAttribute('aria-modal')).toBe('true');
    expect(dlg.getAttribute('aria-labelledby')).toBeTruthy();
    await fireEvent.keyDown(dlg, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('opens from the toolbar Share button and returns focus on close', async () => {
    const { getByRole, queryByRole, getByTestId } = render(App, { embed: true, config: { lang: 'en' } });
    const btn = getByTestId('share-button');
    btn.focus();
    await fireEvent.click(btn);
    expect(getByRole('dialog')).toBeTruthy();
    await fireEvent.keyDown(getByRole('dialog'), { key: 'Escape' });
    expect(queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(btn);
  });
});
