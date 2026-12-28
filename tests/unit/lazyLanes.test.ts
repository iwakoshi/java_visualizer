import { render, screen } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PARAMS } from '../../src/embed/params';
import { runJit } from '../../src/engine/jit';
import { simulate } from '../../src/engine/simulate';
import { stateAt } from '../../src/engine/state';
import { withBuildScale } from '../../src/engine/timescale';
import { SCENARIOS } from '../../src/scenarios';
import App from '../../src/ui/App.svelte';

vi.mock('../../src/engine/jit', async (original) => {
  const real = await original<typeof import('../../src/engine/jit')>();
  return { ...real, runJit: vi.fn(real.runJit) };
});
const lanesRun = () => vi.mocked(runJit).mock.calls.map(([lane]) => lane);

describe('a lane runs only when something reads it', () => {
  beforeEach(() => void vi.mocked(runJit).mockClear());

  it('simulate and stateAt run the lanes read, once each', () => {
    const tl = withBuildScale(simulate(SCENARIOS.orders, DEFAULT_PARAMS), ['traditional', 'quarkus-jvm']);
    const st = stateAt(tl, SCENARIOS.orders, 20000);
    expect(tl.lanes.map((l) => [l.lane, l.readyMs > 0])).toHaveLength(4);
    expect(lanesRun()).toEqual([]);
    expect(st.lanes['quarkus-jvm'].methods.length).toBeGreaterThan(0);
    expect(st.lanes['quarkus-jvm']).toBe(st.lanes['quarkus-jvm']);
    expect(stateAt(tl, SCENARIOS.orders, 30000).lanes['quarkus-jvm'].ready).toBe(true);
    expect(lanesRun()).toEqual(['quarkus-jvm']);
  });

  it('the map opens with the lane in focus alone; compare runs the lanes it shows', async () => {
    const { unmount } = render(App, { embed: true, config: { mode: 'map', lane: 'quarkus-jvm' } });
    expect(screen.getByTestId('main-view')).toBeTruthy();
    expect(lanesRun()).toEqual(['quarkus-jvm']);
    unmount();
    vi.mocked(runJit).mockClear();
    render(App, { embed: true, config: { mode: 'compare', lanes: ['traditional', 'native'], lane: 'traditional' } });
    expect(lanesRun()).toEqual(['traditional']);
  });
});
