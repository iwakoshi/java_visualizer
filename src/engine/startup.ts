import { activeProcessorCount, resolveCollector } from '../flags/rules';
import type { BlockId, EventKind, LaneId, Params, Phase, Scenario, Segment, TimelineEvent } from './types';
import * as C from './constants';
import { cacheAccepted } from './lanes';

export interface LaneBuild {
  buildSegments: Segment[];
  runSegments: Segment[];
  events: TimelineEvent[];
  buildEndMs: number;
  readyMs: number;
}

interface Step { kind: EventKind; block: BlockId; ms: number; data?: Record<string, string | number> }

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function buildSteps(lane: LaneId, s: Scenario, beans: number): Step[] {
  const javac = C.JAVAC_BASE_MS + C.JAVAC_PER_BEAN_MS * beans;
  const steps: Step[] = [{ kind: 'javac.parse', block: 'javac', ms: javac * 0.4 }];
  s.apRounds.forEach((r) => steps.push({ kind: 'ap.round', block: 'javac', ms: C.AP_MS, data: { round: r.round } }));
  steps.push({ kind: 'javac.emit', block: 'javac', ms: javac * 0.6 });
  if (lane === 'quarkus-jvm' || lane === 'native') {
    steps.push({ kind: 'augment.generate', block: 'augmentation', ms: C.AUGMENT_BASE_MS + C.AUGMENT_PER_BEAN_MS * beans });
  }
  if (lane === 'native') {
    const native = C.NATIVE_BASE_MS + C.NATIVE_PER_BEAN_MS * beans;
    steps.push({ kind: 'native.analysis', block: 'native-image', ms: native * 0.4 });
    steps.push({ kind: 'native.compile', block: 'native-image', ms: native * 0.6 });
  }
  if (lane === 'traditional-aot') {
    // JDK 25 AOT cache: a training run of the app, then the cache is created from what it recorded.
    steps.push({ kind: 'aot.train', block: 'aot-cache', ms: C.AOT_TRAIN_BASE_MS + C.AOT_TRAIN_PER_BEAN_MS * beans });
    steps.push({ kind: 'aot.create', block: 'aot-cache', ms: C.AOT_CREATE_BASE_MS + C.AOT_CREATE_PER_BEAN_MS * beans });
  }
  return steps;
}

function runSteps(lane: LaneId, beans: number, aotCache: Params['aotCache']): Step[] {
  if (lane === 'native') {
    return [{ kind: 'native.boot', block: 'native-image', ms: C.NATIVE_START_BASE_MS + C.NATIVE_START_PER_BEAN_MS * beans }];
  }
  if (lane === 'quarkus-jvm') {
    return [
      { kind: 'jvm.boot', block: 'classloading', ms: C.JVM_BOOT_MS },
      { kind: 'di.wire', block: 'augmentation', ms: C.QUARKUS_START_PER_BEAN_MS * beans },
    ];
  }
  // with the cache accepted, the classes come from it: scan and reflection have less to do
  const classWork = cacheAccepted(lane, { aotCache }) ? C.AOT_CLASS_WORK_FACTOR : 1;
  return [
    { kind: 'jvm.boot', block: 'classloading', ms: C.JVM_BOOT_MS },
    { kind: 'cl.scan', block: 'classloading', ms: C.SCAN_PER_BEAN_MS * beans * classWork },
    { kind: 'reflection', block: 'classloading', ms: C.REFLECTION_PER_BEAN_MS * beans * classWork },
    { kind: 'di.wire', block: 'classloading', ms: C.DI_PER_BEAN_MS * beans },
  ];
}

function layout(lane: LaneId, phase: Phase, steps: Step[], factor: number) {
  const segments: Segment[] = [];
  const events: TimelineEvent[] = [];
  let t = 0;
  for (const st of steps) {
    const end = t + st.ms * factor;
    segments.push({ lane, phase, kind: st.kind, block: st.block, start: t, end });
    events.push({ lane, phase, t, kind: st.kind, block: st.block, data: { ...(st.data ?? {}), durationMs: end - t } });
    t = end;
  }
  return { segments, events, endMs: t };
}

export function buildLane(lane: LaneId, s: Scenario, p: Params): LaneBuild {
  const fromCache = cacheAccepted(lane, p);
  const runWith = resolveCollector(lane, p).collector;
  // JDK 25: with ZGC the cache still serves classes, but no archived heap objects (JEP 516 is JDK 26)
  const cacheSource = runWith === 'zgc' ? 'aot-cache-zgc' : 'aot-cache';
  const build = layout(lane, 'build', buildSteps(lane, s, p.beans), 1);
  const startupCpuFactor = 1 / clamp(activeProcessorCount(p) / 2, 0.5, 1);
  const run = layout(lane, 'run', runSteps(lane, p.beans, p.aotCache), startupCpuFactor);
  const readyMs = run.endMs;

  const events: TimelineEvent[] = [...build.events];
  events.push(...run.events);
  if (lane === 'traditional-aot' && p.aotCache === 'rejected') {
    // pushed after the run events so the stable sort places it after jvm.boot (both at t=0)
    events.push({ lane, phase: 'run', t: 0, kind: 'aot.rejected', block: 'classloading', data: { reason: 'gc', trainedWith: runWith === 'zgc' ? 'g1' : 'zgc', runWith } });
  }
  if (lane !== 'native') {
    // class loading spreads over jvm.boot (+ cl.scan when the classes are not served from the cache)
    const spanEnd = fromCache
      ? run.segments.find((x) => x.kind === 'jvm.boot')!.end
      : run.segments.find((x) => x.kind === 'cl.scan')?.end ?? run.segments.find((x) => x.kind === 'jvm.boot')!.end;
    const n = s.classes.length;
    s.classes.forEach((c, i) => events.push({
      lane, phase: 'run', t: ((i + 0.5) / n) * spanEnd, kind: 'cl.load', block: 'classloading',
      data: { class: c.name, loader: c.loader, ...(fromCache ? { source: cacheSource } : {}) },
    }));
  }
  events.push({
    lane, phase: 'run', t: readyMs, kind: 'ready', block: lane === 'native' ? 'native-image' : 'engine', data: {},
  });

  const order = (e: TimelineEvent) => (e.phase === 'build' ? 0 : 1);
  events.sort((a, b) => order(a) - order(b) || a.t - b.t);

  return {
    buildSegments: build.segments, runSegments: run.segments, events,
    buildEndMs: build.endMs, readyMs,
  };
}
