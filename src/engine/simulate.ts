import { costFactorsAt } from './bets';
import { buildLane, type LaneBuild } from './startup';
import { runJit } from './jit';
import { callsPerRequestMap, runNative } from './throughput';
import * as C from './constants';
import { ALL_LANES } from './lanes';
import type { Collector, Compilation, LaneId, LaneSample, LaneTimeline, MethodState, Params, Scenario, Segment, Tier, Timeline, TimelineEvent } from './types';

const WARM_FRACTION = 0.95;

type Label = 'interp' | 'c1' | 'c2';
const tierLabel = (tier: Tier | 'aot'): Label => (tier === 0 ? 'interp' : tier === 4 ? 'c2' : 'c1');

/** Tier label that carries the largest share of the per-request cost at this sample. */
function dominantLabel(sample: LaneSample, calls: Map<string, number>, factorOf: (m: MethodState) => number): Label {
  const cost: Record<Label, number> = { interp: 0, c1: 0, c2: 0 };
  for (const m of sample.methods) cost[tierLabel(m.tier)] += (calls.get(m.id) ?? 1) * C.COST_US[m.tier] * factorOf(m);
  let best: Label = 'interp';
  for (const l of ['c1', 'c2'] as const) if (cost[l] > cost[best]) best = l;
  return best;
}

/** Warm-up segments of a JVM lane: a new one whenever the dominant tier changes; 'warm' once the CPU capacity passes 95% of its peak (the thread pool limit does not count). */
function warmupSegments(
  lane: LaneId, samples: LaneSample[], readyMs: number, runEndMs: number, calls: Map<string, number>,
  factorsAt: ReturnType<typeof costFactorsAt>,
): Segment[] {
  const peak = samples.reduce((m, x) => Math.max(m, x.cpuRps), 0);
  const out: Segment[] = [];
  let warm = false;
  for (const sample of samples) {
    if (sample.t < readyMs) continue;
    warm = warm || sample.cpuRps >= WARM_FRACTION * peak;
    const label = warm ? 'warm' : dominantLabel(sample, calls, factorsAt(sample.t));
    const last = out[out.length - 1];
    if (last?.label === label) continue;
    if (last) last.end = sample.t;
    out.push({ lane, phase: 'run', kind: 'jit.compiled', block: 'engine', start: out.length ? sample.t : readyMs, end: runEndMs, label });
  }
  if (out.length) out[0].start = readyMs;
  return out;
}

type LaneRun = Pick<LaneTimeline, 'segments' | 'events' | 'throughput' | 'samples' | 'collector' | 'compilations'>;

function runLane(lane: LaneId, b: LaneBuild, s: Scenario, p: Params, runEndMs: number): LaneRun {
  let samples: LaneSample[];
  let events: TimelineEvent[];
  let warm: Segment[];
  let collector: Collector;
  let compilations: Compilation[] = [];
  if (lane === 'native') {
    const nat = runNative(s, p, b.readyMs, runEndMs);
    samples = nat.samples;
    collector = nat.collector;
    events = [...b.events, ...nat.gcEvents];
    warm = [{ lane, phase: 'run', kind: 'jit.compiled', block: 'native-image', start: b.readyMs, end: runEndMs, label: 'aot' }];
  } else {
    const jit = runJit(lane, s, p, b.readyMs, runEndMs);
    samples = jit.samples;
    collector = jit.collector;
    compilations = jit.compilations;
    events = [...b.events, ...jit.events, ...jit.gcEvents];
    warm = warmupSegments(lane, samples, b.readyMs, runEndMs, callsPerRequestMap(s), costFactorsAt(s, p));
  }
  const order = (e: TimelineEvent) => (e.phase === 'build' ? 0 : 1);
  events = events.map((e, i) => ({ e, i })).sort((a, c) => order(a.e) - order(c.e) || a.e.t - c.e.t || a.i - c.i).map((x) => x.e);
  return {
    segments: [...b.buildSegments, ...b.runSegments, ...warm],
    events,
    throughput: samples.map(({ t, rps }) => ({ t, rps })),
    samples,
    collector,
    compilations,
  };
}

/**
 * The timeline of every lane. A lane's run, the slow part, is computed when one of its fields is first read, and kept:
 * the page opens showing one to three of the four lanes. Its build and readyMs are ready at once.
 */
export function simulate(s: Scenario, p: Params): Timeline {
  const runEndMs = C.RUN_END_MS;
  const lanes: LaneTimeline[] = ALL_LANES.map((lane) => {
    const b = buildLane(lane, s, p);
    let done: LaneRun | null = null;
    const run = () => (done ??= runLane(lane, b, s, p, runEndMs));
    return {
      lane, buildEndMs: b.buildEndMs, readyMs: b.readyMs,
      get segments() { return run().segments; },
      get events() { return run().events; },
      get throughput() { return run().throughput; },
      get samples() { return run().samples; },
      get collector() { return run().collector; },
      get compilations() { return run().compilations; },
    };
  });
  return {
    scenarioId: s.id, params: p, lanes, runEndMs,
    maxBuildMs: Math.max(...lanes.map((l) => l.buildEndMs)),
  };
}
