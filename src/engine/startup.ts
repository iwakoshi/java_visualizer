import { activeProcessorCount } from '../flags/rules';
import type { BlockId, EventKind, LaneId, Params, Phase, Scenario, Segment, TimelineEvent } from './types';
import * as C from './constants';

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
  if (lane !== 'traditional') {
    steps.push({ kind: 'augment.generate', block: 'augmentation', ms: C.AUGMENT_BASE_MS + C.AUGMENT_PER_BEAN_MS * beans });
  }
  if (lane === 'native') {
    const native = C.NATIVE_BASE_MS + C.NATIVE_PER_BEAN_MS * beans;
    steps.push({ kind: 'native.analysis', block: 'native-image', ms: native * 0.4 });
    steps.push({ kind: 'native.compile', block: 'native-image', ms: native * 0.6 });
  }
  return steps;
}

function runSteps(lane: LaneId, beans: number): Step[] {
  if (lane === 'native') {
    return [{ kind: 'native.boot', block: 'native-image', ms: C.NATIVE_START_BASE_MS + C.NATIVE_START_PER_BEAN_MS * beans }];
  }
  if (lane === 'quarkus-jvm') {
    return [
      { kind: 'jvm.boot', block: 'classloading', ms: C.JVM_BOOT_MS },
      { kind: 'di.wire', block: 'augmentation', ms: C.QUARKUS_START_PER_BEAN_MS * beans },
    ];
  }
  return [
    { kind: 'jvm.boot', block: 'classloading', ms: C.JVM_BOOT_MS },
    { kind: 'cl.scan', block: 'classloading', ms: C.SCAN_PER_BEAN_MS * beans },
    { kind: 'reflection', block: 'classloading', ms: C.REFLECTION_PER_BEAN_MS * beans },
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

export function buildLane(requested: LaneId, s: Scenario, p: Params): LaneBuild {
  // Task 1: the AOT-cache lane still behaves like the traditional one; `requested` only labels segments/events.
  const lane: LaneId = requested === 'traditional-aot' ? 'traditional' : requested;
  const build = layout(requested, 'build', buildSteps(lane, s, p.beans), 1);
  const startupCpuFactor = 1 / clamp(activeProcessorCount(p) / 2, 0.5, 1);
  const run = layout(requested, 'run', runSteps(lane, p.beans), startupCpuFactor);
  const readyMs = run.endMs;

  const events: TimelineEvent[] = [...build.events, ...run.events];
  if (lane !== 'native') {
    // class loading spreads over jvm.boot (+ cl.scan on the traditional lane)
    const spanEnd = run.segments.find((x) => x.kind === 'cl.scan')?.end
      ?? run.segments.find((x) => x.kind === 'jvm.boot')!.end;
    const n = s.classes.length;
    s.classes.forEach((c, i) => events.push({
      lane: requested, phase: 'run', t: ((i + 0.5) / n) * spanEnd, kind: 'cl.load', block: 'classloading',
      data: { class: c.name, loader: c.loader },
    }));
  }
  events.push({
    lane: requested, phase: 'run', t: readyMs, kind: 'ready', block: lane === 'native' ? 'native-image' : 'engine', data: {},
  });

  const order = (e: TimelineEvent) => (e.phase === 'build' ? 0 : 1);
  events.sort((a, b) => order(a) - order(b) || a.t - b.t);

  return {
    buildSegments: build.segments, runSegments: run.segments, events,
    buildEndMs: build.endMs, readyMs,
  };
}
