import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS } from '../../src/embed/params';
import { RUN_END_MS, SAFEPOINT_MS, SAFEPOINT_STORY_MS, SIM_STEP_MS } from '../../src/engine/constants';
import { stateAt } from '../../src/engine/state';
import { createGcLoop } from '../../src/engine/throughput';
import { toSim, toStory } from '../../src/engine/timescale';
import type { Params, TimelineEvent } from '../../src/engine/types';
import { activeProcessorCount, gcThreadCounts } from '../../src/flags/rules';
import { SCENARIOS } from '../../src/scenarios';
import { firstShownPause, sim, timelineWithStall, withEvents } from './helpers/pauses';

const s = SCENARIOS.orders;
const PARALLEL: Partial<Params> = { gc: 'parallel', ramGb: 1, load: 20000 };

// full simulations: generous timeout for a loaded parallel suite
describe('safepoint part of a pause', { timeout: 20000 }, () => {
  it.each(['serial', 'parallel', 'g1', 'zgc'] as const)('every %s pause has a safepoint part shorter than the pause (rule 8)', (gc) => {
    for (const l of sim({ gc, ramGb: 1, load: 20000 }).lanes) {
      const pauses = l.events.filter((x) => x.data.pause === true);
      expect(pauses.length, l.lane).toBeGreaterThan(0);
      for (const e of pauses) {
        expect(e.data.safepointMs).toBe(SAFEPOINT_MS[l.collector]);
        expect(e.data.safepointMs).toBeGreaterThan(0);
        expect(Number(e.data.safepointMs)).toBeLessThan(Number(e.data.durationMs));
      }
      l.events.filter((x) => x.data.pause !== true).forEach((e) => expect(e.data).not.toHaveProperty('safepointMs'));
    }
  });

  it('a stall emitted by the engine has no safepoint part (rule 8)', () => {
    const p: Params = { ...DEFAULT_PARAMS, gc: 'zgc', load: 1e7, ramGb: 1, cores: 4 };
    const loop = createGcLoop('traditional', p);
    for (let t = 0; t <= RUN_END_MS; t += SIM_STEP_MS) loop.step(t, activeProcessorCount(p), (c) => c * 100000);
    const stalls = loop.events.filter((e) => e.kind === 'gc.stall');
    expect(stalls.length).toBeGreaterThan(0);
    stalls.forEach((e) => expect(e.data).not.toHaveProperty('safepointMs'));
  });
});

describe('safepoint stages on screen', { timeout: 20000 }, () => {
  it('workers stop one by one, then the GC threads take the cores (rule 9)', () => {
    const { tl, from } = firstShownPause('traditional', PARALLEL);
    const seen = new Set<number>();
    let last = -1;
    for (let ms = from; ms < from + 100; ms += 5) {
      const st = stateAt(tl, s, ms).lanes.traditional;
      expect(st.gc.pause!.stage).toBe('arriving');
      expect(st.gc.pause!.safepointMs).toBe(SAFEPOINT_MS.parallel);
      expect(st.threads.some((t) => t.kind === 'gc')).toBe(false);
      const stopped = st.threads.filter((t) => t.paused);
      stopped.forEach((t) => expect(t.core).toBeNull());
      expect(stopped.length).toBeGreaterThanOrEqual(last);
      last = stopped.length;
      seen.add(last);
    }
    const st = stateAt(tl, s, from + 110).lanes.traditional;
    expect(st.gc.pause!.stage).toBe('stopped');
    expect(st.gc.pause!.safepointMs).toBe(SAFEPOINT_MS.parallel);
    const app = st.threads.filter((t) => t.kind === 'app');
    expect(app.every((t) => t.paused && t.core === null)).toBe(true);
    expect(st.threads.some((t) => t.kind === 'gc' && t.core !== null)).toBe(true);
    // one by one: every count from none to all is on screen
    expect([...seen]).toEqual(Array.from({ length: app.length + 1 }, (_, i) => i));
  });

  it('a worker that has not stopped keeps its core while the others stop', () => {
    const { tl, from } = firstShownPause('traditional', PARALLEL);
    const cores = (ms: number) => new Map(stateAt(tl, s, ms).lanes.traditional.threads.filter((t) => t.kind === 'app').map((t) => [t.name, t]));
    const start = cores(from);
    expect([...start.values()].some((t) => t.core !== null)).toBe(true);
    for (let ms = from; ms < from + 100; ms += 5) {
      for (const [name, t] of cores(ms)) if (!t.paused) expect(t.core, `${name} at ${ms}`).toBe(start.get(name)!.core);
    }
  });

  it('a pause cut short by a full GC arrives in the first third of what is shown', () => {
    const { tl: base, from } = firstShownPause('traditional', PARALLEL);
    const cut = from + 120;
    const full: TimelineEvent = {
      lane: 'traditional', phase: 'run', t: toSim(cut, base).simMs, kind: 'gc.full', block: 'memory',
      data: { collector: 'parallel', pause: true, durationMs: 50, safepointMs: 0.2, freedMb: 0, promotedMb: 0, threads: 4 },
    };
    const tl = withEvents(base, 'traditional', [full]);
    const pauseAt = (ms: number) => stateAt(tl, s, ms).lanes.traditional.gc.pause!;
    expect(pauseAt(from + 38)).toMatchObject({ stage: 'arriving' });
    expect(pauseAt(from + 42)).toMatchObject({ stage: 'stopped' });
    expect(pauseAt(from + 42).kind).not.toBe('gc.full');
    expect(pauseAt(cut + 1)).toMatchObject({ kind: 'gc.full', stage: 'arriving' });
    expect(pauseAt(cut + SAFEPOINT_STORY_MS + 1)).toMatchObject({ kind: 'gc.full', stage: 'stopped' });
  });

  it('ZGC: ZWorkers of a concurrent cycle stay listed while the workers arrive', () => {
    const { tl, from } = firstShownPause('traditional', { gc: 'zgc', ramGb: 1, load: 20000 });
    const states = Array.from({ length: 20 }, (_, i) => stateAt(tl, s, from + 5 * i).lanes.traditional);
    const conc = gcThreadCounts('zgc', activeProcessorCount(tl.params)).concurrent;
    expect(states.some((st) => st.gc.concurrentThreads === conc)).toBe(true);
    for (const st of states) {
      expect(st.gc.pause!.stage).toBe('arriving');
      expect(st.threads.filter((t) => t.kind === 'gc')).toHaveLength(st.gc.concurrentThreads);
    }
  });

  it('an allocation stall has no arriving stage', () => {
    const { tl, t } = timelineWithStall();
    const first = Math.ceil(toStory('run', t, tl));
    expect(stateAt(tl, s, first - 1).lanes.traditional.gc.pause).toBeNull();
    const st = stateAt(tl, s, first).lanes.traditional;
    expect(st.gc.pause).toMatchObject({ kind: 'gc.stall', stage: 'stopped', safepointMs: null });
    expect(st.threads.filter((x) => x.kind === 'app').every((x) => x.paused && x.core === null)).toBe(true);
  });

  it('the same instant gives the same state, whatever was read before (rule 10)', () => {
    const { tl, from } = firstShownPause('traditional', PARALLEL);
    const a = stateAt(tl, s, from + 50);
    stateAt(tl, s, from + 5000);
    expect(stateAt(structuredClone(tl), s, from + 50)).toEqual(a);
  });
});
