import { describe, expect, it } from 'vitest';
import { simulationQuery } from '../../src/config/links';
import { DEFAULT_INPUT, planConfig, type ConfigInput, type ConfigPlan } from '../../src/config/model';
import { DEFAULT_PARAMS, parseConfig } from '../../src/embed/params';

/** The link of an input, read back as the visualizer reads it. */
function follow(over: Partial<ConfigInput> = {}, lang: 'pt' | 'en' = 'pt') {
  const input = { ...DEFAULT_INPUT, ...over };
  const link = simulationQuery(input, planConfig(input) as ConfigPlan, lang);
  return { ...link, view: parseConfig(new URLSearchParams(link.query), ['orders']) };
}

describe('the link to the simulation', () => {
  it('carries the CPU, the limit, the collector and the memory of the default', () => {
    const { view, ramGb, approx } = follow();
    expect(view.params).toEqual({ ...DEFAULT_PARAMS, cores: 2, containerCpuLimit: 2, gc: 'g1', ramGb: 2 });
    expect(view).toMatchObject({ mode: 'compare', lanes: ['traditional'], lane: 'traditional', lang: 'pt' });
    expect({ ramGb, approx }).toEqual({ ramGb: 2, approx: false });
  });

  it.each([
    [896, 1, true],
    [1536, 1, true], // a tie goes to the smaller size
    [3072, 2, true],
    [4096, 4, false],
    [65536, 16, true],
  ])('a limit of %i MiB simulates %i GB (approximation: %s)', (memMb, ram, approximate) => {
    const { view, ramGb, approx } = follow({ memMb });
    expect([view.params.ramGb, ramGb, approx]).toEqual([ram, ram, approximate]);
  });

  it('native shows the native lane and no collector', () => {
    const { view } = follow({ app: 'native' }, 'en');
    expect(view).toMatchObject({ lanes: ['native'], lane: 'native', lang: 'en' });
    expect(view.params.gc).toBe('default');
  });

  it('without a CPU limit has none, and a fraction of CPU keeps its limit', () => {
    expect(follow({ limitCpu: false }).view.params).toMatchObject({ cores: 2, containerCpuLimit: null });
    expect(follow({ cpu: 0.5 }).view.params).toMatchObject({ cores: 1, containerCpuLimit: 0.5 });
  });
});
