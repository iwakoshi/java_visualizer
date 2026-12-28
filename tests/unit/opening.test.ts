import { render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runJit } from '../../src/engine/jit';
import { nextTask, runInTurns } from '../../src/ui/opening';
import App from '../../src/ui/App.svelte';

vi.mock('../../src/engine/jit', async (original) => {
  const real = await original<typeof import('../../src/engine/jit')>();
  return { ...real, runJit: vi.fn(real.runJit) };
});
const lanesRun = () => vi.mocked(runJit).mock.calls.map(([lane]) => lane);

/** A queue the test empties by hand: each turn is one browser task. */
function manualTurns() {
  const queue: (() => void)[] = [];
  return {
    defer: (step: () => void) => void queue.push(step),
    turn: () => queue.shift()?.(),
    pending: () => queue.length > 0,
    finish() { while (queue.length) queue.shift()!(); },
  };
}

beforeEach(() => {
  vi.mocked(runJit).mockClear();
  localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe('runInTurns', () => {
  it('runs one step per turn, in order, and stops when cancelled', () => {
    const q = manualTurns();
    const seen: number[] = [];
    const cancel = runInTurns([1, 2, 3].map((n) => () => seen.push(n)), q.defer);
    expect(seen).toEqual([]);
    q.turn();
    expect(seen).toEqual([1]);
    q.turn();
    cancel();
    q.finish();
    expect(seen).toEqual([1, 2]);
  });

  it('nextTask lets the current task end first', async () => {
    const seen: string[] = [];
    await new Promise<void>((done) => {
      nextTask(() => { seen.push('step'); done(); });
      queueMicrotask(() => seen.push('microtask'));
    });
    expect(seen).toEqual(['microtask', 'step']);
  });
});

describe('opening in turns', () => {
  it('shows the toolbar first and ends with the same page as opening at once', () => {
    const config = { lang: 'en', mode: 'compare' } as const;
    const whole = render(App, { embed: true, config });
    const text = whole.getByTestId('app-root').textContent;
    whole.unmount();

    const q = manualTurns();
    const onOpened = vi.fn();
    render(App, { embed: true, config, defer: q.defer, onOpened });
    const root = screen.getByTestId('app-root');
    expect(screen.getByRole('button', { name: 'Run' })).toBeTruthy();
    expect(screen.queryByTestId('main-view')).toBeNull();
    expect(root.getAttribute('aria-busy')).toBe('true');
    q.finish();
    expect(onOpened).toHaveBeenCalledOnce();
    expect(root.hasAttribute('aria-busy')).toBe(false);
    expect(root.textContent).toBe(text);
  });

  it('runs at most one lane per turn, each lane once', () => {
    const q = manualTurns();
    render(App, { embed: true, config: { mode: 'compare', lanes: ['traditional', 'quarkus-jvm'] }, defer: q.defer });
    expect(lanesRun()).toEqual([]);
    while (q.pending()) {
      const before = lanesRun().length;
      q.turn();
      expect(lanesRun().length - before).toBeLessThanOrEqual(1);
    }
    expect(lanesRun()).toEqual(['traditional', 'quarkus-jvm']);
  });

  it('a narrow container never builds the side panels', () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(360);
    const q = manualTurns();
    render(App, { embed: true, config: { lang: 'en' }, defer: q.defer });
    while (q.pending()) {
      q.turn();
      expect(document.querySelector('aside')).toBeNull();
    }
    expect(screen.getByTestId('main-view')).toBeTruthy();
    vi.restoreAllMocks();
  });

  it('autoplay, the visibility gate and the tour wait for the whole page', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const gate = vi.fn(() => () => {});
    let q = manualTurns();
    const gated = render(App, { embed: true, config: { lang: 'en', autoplay: true }, autoplayGate: gate, defer: q.defer });
    expect(gate).not.toHaveBeenCalled();
    q.finish();
    expect(gate).toHaveBeenCalledOnce();
    gated.unmount();

    q = manualTurns();
    render(App, { embed: false, config: { lang: 'en', autoplay: true }, defer: q.defer });
    expect(screen.getByRole('button', { name: 'Run' })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    q.finish();
    await tick();
    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('removing the page while it opens stops the remaining turns', () => {
    const q = manualTurns();
    const onOpened = vi.fn();
    const { unmount } = render(App, { embed: true, config: {}, defer: q.defer, onOpened });
    q.turn();
    unmount();
    q.finish();
    expect(onOpened).not.toHaveBeenCalled();
  });
});
