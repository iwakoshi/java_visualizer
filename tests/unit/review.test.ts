import { fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS } from '../../src/embed/params';
import { simulate } from '../../src/engine/simulate';
import { STORY_BUILD_MS, toStory, withBuildScale } from '../../src/engine/timescale';
import type { LaneId, Params } from '../../src/engine/types';
import { ciCompilerCount, computeFlags } from '../../src/flags/rules';
import { SCENARIOS } from '../../src/scenarios';
import App from '../../src/ui/App.svelte';
import { initWindows } from '../../src/ui/map/classInit';
import MapView from '../../src/ui/map/MapView.svelte';
import ExplanationPanel from '../../src/ui/panels/ExplanationPanel.svelte';
import FlagsPanel from '../../src/ui/panels/FlagsPanel.svelte';
import SettingsPanel from '../../src/ui/panels/SettingsPanel.svelte';
import { jvContext } from './helpers/jv.svelte';

/**
 * Printed by Temurin 25.0.2 with -XX:+UseG1GC -XX:ActiveProcessorCount=n -XX:+PrintFlagsFinal:
 * [cpus, CICompilerCount (tiered), CICompilerCount (C1 only or C2 only), ParallelGCThreads, ConcGCThreads].
 */
const JVM_25 = [
  [1, 2, 1, 1, 1], [2, 2, 1, 2, 1], [3, 2, 1, 3, 1], [4, 3, 3, 4, 1], [5, 3, 3, 5, 1], [8, 4, 4, 8, 2], [9, 4, 4, 8, 2],
  [12, 4, 4, 10, 3], [16, 12, 12, 13, 3], [24, 12, 12, 18, 5], [32, 15, 15, 23, 6], [64, 18, 18, 43, 11],
  [128, 21, 21, 83, 21], [256, 36, 36, 163, 41],
] as const;

describe('flag values match a real JDK 25', () => {
  it.each(JVM_25)('%i CPUs', (cores, tiered, single, pgc, cgc) => {
    const val = (over: Partial<Params>, flag: string) =>
      Number(computeFlags({ ...DEFAULT_PARAMS, cores, ...over }).find((f) => f.flag === flag)!.value);
    expect(val({}, 'CICompilerCount')).toBe(tiered);
    expect(val({ tieredCompilation: false }, 'CICompilerCount')).toBe(single);
    expect(val({ tieredStopAtLevel: 1 }, 'CICompilerCount')).toBe(single);
    expect(val({ gc: 'g1' }, 'ParallelGCThreads')).toBe(pgc);
    expect(val({ gc: 'g1' }, 'ConcGCThreads')).toBe(cgc);
  });

  it('splits a single compiler thread into the only compiler that exists', () => {
    expect(ciCompilerCount(2, { tieredCompilation: false, tieredStopAtLevel: 4 })).toEqual({ total: 1, c1: 0, c2: 1 });
    expect(ciCompilerCount(2, { tieredCompilation: true, tieredStopAtLevel: 1 })).toEqual({ total: 1, c1: 1, c2: 0 });
  });

  it('the rule text floors log2(n) and shows the minimum of the mode', () => {
    const rule = (over: Partial<Params>) =>
      computeFlags({ ...DEFAULT_PARAMS, cores: 12, ...over }).find((f) => f.flag === 'CICompilerCount')!.rule.en;
    expect(rule({})).toContain('max(⌊⌊log₂(n)⌋ · ⌊log₂(log₂(n))⌋ · 3/2⌋, 2) = 4');
    expect(rule({ tieredCompilation: false })).toContain('3/2⌋, 1) = 4');
  });
});

describe('build scale', () => {
  const tl = simulate(SCENARIOS.orders, DEFAULT_PARAMS);
  it('spans the longest build of the given lanes only', () => {
    const end = (l: LaneId) => tl.lanes.find((x) => x.lane === l)!.buildEndMs;
    expect(withBuildScale(tl, ['traditional', 'quarkus-jvm']).maxBuildMs).toBe(end('quarkus-jvm'));
    expect(withBuildScale(tl, ['traditional']).maxBuildMs).toBe(end('traditional'));
    expect(withBuildScale(tl, ['traditional', 'quarkus-jvm', 'native']).maxBuildMs).toBe(end('native'));
    expect(toStory('build', end('quarkus-jvm'), withBuildScale(tl, ['quarkus-jvm']))).toBe(STORY_BUILD_MS);
  });

  it('in the App, hiding native stretches the remaining build bars to the full width', async () => {
    const { container, getByLabelText } = render(App, { embed: true, config: { lang: 'en', mode: 'compare' } });
    const width = () => parseFloat(container.querySelector<HTMLElement>('[data-lane="quarkus-jvm"][data-kind="augment.generate"]')!.style.width);
    const before = width();
    await fireEvent.click(getByLabelText('Quarkus native (GraalVM AOT)'));
    expect(width()).toBeGreaterThan(before * 5);
  });
});

describe('class initialization', () => {
  it.each(['traditional', 'quarkus-jvm'] as const)('%s: app classes initialize during DI, not when loaded', (id) => {
    const lane = simulate(SCENARIOS.orders, DEFAULT_PARAMS).lanes.find((l) => l.lane === id)!;
    const di = lane.segments.find((s) => s.kind === 'di.wire')!;
    const loads = lane.events.filter((e) => e.kind === 'cl.load');
    initWindows(lane).forEach((w, i) => {
      expect(w.start).toBeGreaterThanOrEqual(loads[i].t);
      expect(w.end).toBeGreaterThan(w.start);
      if (loads[i].data.loader !== 'app') return;
      expect(w.start).toBeGreaterThanOrEqual(di.start);
      expect(w.end).toBeLessThanOrEqual(di.end + 1e-6);
    });
  });

  it('the zoom leaves app classes uninitialized until the DI step', async () => {
    const { ctx, context } = jvContext({ mode: 'map', lang: 'en', lane: 'traditional', zoom: 'classloading' });
    const { container } = render(MapView, { context });
    const lane = ctx.timeline.lanes.find((l) => l.lane === 'traditional')!;
    const at = async (kind: string, edge: 'start' | 'end') => {
      ctx.clock.seek(toStory('run', lane.segments.find((s) => s.kind === kind)![edge], ctx.timeline) + 1);
      await tick();
      return [...container.querySelectorAll<HTMLElement>('[data-phase="init"]')].filter((e) => e.dataset.on === 'true').length;
    };
    const notApp = ctx.scenario.classes.filter((c) => c.loader !== 'app').length;
    expect(await at('reflection', 'start')).toBe(notApp);
    expect(await at('di.wire', 'end')).toBe(ctx.scenario.classes.length);
  });
});

describe('native lane flags', () => {
  it('GC thread flags do not apply either, with their own reason', () => {
    const { context } = jvContext({ lane: 'native' });
    const { getByTestId } = render(FlagsPanel, { context });
    for (const f of ['ParallelGCThreads', 'ConcGCThreads']) {
      const li = getByTestId(`flag-${f}`);
      expect(li.dataset.na, f).toBe('true');
      expect(li.querySelector('[title]')!.getAttribute('title'), f).toContain('Serial GC');
    }
  });
});

describe('official sources', () => {
  it('the traditional lane never links to Quarkus', async () => {
    const { ctx, context } = jvContext({ lane: 'traditional' });
    const { container } = render(ExplanationPanel, { context });
    const lane = ctx.timeline.lanes.find((l) => l.lane === 'traditional')!;
    for (const kind of ['di.wire', 'ready']) {
      ctx.clock.seek(toStory('run', lane.events.find((e) => e.kind === kind)!.t, ctx.timeline) + 1);
      await tick();
      expect(container.querySelector('code')!.textContent).toBe(kind);
      expect(container.querySelector('a')!.href).not.toContain('quarkus');
    }
  });
});

describe('slider drafts', () => {
  it('a drag without a change event does not hide a later value set elsewhere', async () => {
    const { ctx, context } = jvContext();
    const { getByLabelText } = render(SettingsPanel, { context });
    const slider = getByLabelText('Núcleos de CPU') as HTMLInputElement;
    // Dragging away and back to the same value fires `input` but never `change`.
    await fireEvent.input(slider, { target: { value: '8' } });
    await fireEvent.input(slider, { target: { value: '4' } });
    ctx.config.params.cores = 16;
    await tick();
    expect(slider.value).toBe('16');
    expect(slider.parentElement!.querySelector('output')!.textContent).toBe('16');
  });
});

describe('-XX:-TieredCompilation', () => {
  it('compiles with C2 after 6650 calls: 1650 until interpreter profiling starts, then 5000 profiled', () => {
    const tl = simulate(SCENARIOS.orders, { ...DEFAULT_PARAMS, tieredCompilation: false });
    const lane = tl.lanes.find((l) => l.lane === 'quarkus-jvm')!;
    const enq = lane.events.find((e) => e.kind === 'jit.enqueue' && e.data.method === 'OrderService.process')!;
    const inv = (t: number) => lane.samples.find((x) => x.t === t)!.methods.find((m) => m.id === 'OrderService.process')!.invocations;
    expect(inv(enq.t)).toBeGreaterThanOrEqual(6650);
    expect(inv(enq.t - 50)).toBeLessThan(6650);
  });
});
