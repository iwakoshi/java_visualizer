import type { Compilation, LaneId, LaneTimeline, TimelineEvent } from './types';

/** A lane's run as the events JDK Flight Recorder would name, and what each recording keeps. Pure. */

export type JfrRow = 'stopped' | 'gc' | 'concurrent' | 'c1' | 'c2' | 'deopt' | 'classes';
export type JfrName = 'jdk.SafepointBegin' | 'jdk.GCPhasePause' | 'jdk.GCPhaseConcurrent' | 'jdk.ZAllocationStall'
  | 'jdk.Compilation' | 'jdk.Deoptimization' | 'jdk.ClassLoad';
export type Recording = 'all' | 'default' | 'profile';
export interface JfrEvent {
  id: number;                    // index in the lane's list
  row: JfrRow; name: JfrName;
  start: number; end: number;    // run ms; end === start for an instant event
  track: number;                 // compiler thread; 1 for ZGC old cycles; else 0
  stopEnd?: number;              // SafepointBegin only: when the app runs again
  source?: TimelineEvent;        // the engine event behind it (none for a compilation)
  compilation?: Compilation;     // jdk.Compilation only
  inlined?: string[];            // jdk.Compilation only: methods of the jit.inline events at its end
}

/** Rows a lane can show, in screen order: only 'stopped' and 'gc' on native. */
export function jfrRows(lane: LaneId): JfrRow[] {
  return lane === 'native' ? ['stopped', 'gc'] : ['stopped', 'gc', 'concurrent', 'c1', 'c2', 'deopt', 'classes'];
}

type Draft = Omit<JfrEvent, 'id'>;

function build(lane: LaneTimeline): JfrEvent[] {
  const key = (method: unknown, t: number) => `${method}@${t}`;
  const compiled = new Map(lane.compilations.map((c) => [key(c.method, c.end), c]));
  const inlined = new Map<string, string[]>();
  for (const e of lane.events) {
    if (e.kind !== 'jit.inline') continue;
    const k = key(e.data.method, e.t);
    inlined.set(k, [...(inlined.get(k) ?? []), String(e.data.inlined)]);
  }

  const out: Draft[] = [];
  const add = (row: JfrRow, name: JfrName, start: number, end: number, more: Partial<Draft>) =>
    out.push({ row, name, start, end, track: 0, ...more });

  for (const e of lane.events) {
    if (e.phase !== 'run') continue;
    const durationMs = Number(e.data.durationMs);
    if (e.data.pause === true) {
      const arrived = e.t + Number(e.data.safepointMs);
      const stopEnd = e.t + durationMs;
      add('stopped', 'jdk.SafepointBegin', e.t, arrived, { stopEnd, source: e });
      add('gc', 'jdk.GCPhasePause', arrived, stopEnd, { source: e });
    }
    if (e.kind === 'gc.concurrent') {
      // ZGC says when its concurrent work runs; a G1 mark is the event itself
      const from = Number(e.data.concurrentFrom ?? e.t);
      const ms = Number(e.data.concurrentMs ?? durationMs);
      add('concurrent', 'jdk.GCPhaseConcurrent', from, from + ms, { track: e.data.cycle === 'old' ? 1 : 0, source: e });
    } else if (e.kind === 'gc.stall') {
      add('stopped', 'jdk.ZAllocationStall', e.t, e.t + durationMs, { source: e });
    } else if (e.kind === 'jit.compiled') {
      const k = key(e.data.method, e.t);
      const c = compiled.get(k);
      if (c) add(c.compiler, 'jdk.Compilation', c.start, c.end, { track: c.thread, compilation: c, inlined: inlined.get(k) });
    } else if (e.kind === 'jit.deopt') {
      add('deopt', 'jdk.Deoptimization', e.t, e.t, { source: e });
    } else if (e.kind === 'cl.load') {
      add('classes', 'jdk.ClassLoad', e.t, e.t, { source: e });
    }
  }

  // Array.sort is stable: ties stay in engine order
  return out.sort((a, b) => a.start - b.start).map((e, id) => ({ id, ...e }));
}

const cache = new WeakMap<LaneTimeline, JfrEvent[]>();

/** The lane's run as JFR events, sorted by start (ties: engine order). Cached per lane object. */
export function jfrEvents(lane: LaneTimeline): JfrEvent[] {
  let events = cache.get(lane);
  if (!events) cache.set(lane, events = build(lane));
  return events;
}

/**
 * Shortest duration (ms) each recording keeps; null: the event is off. JDK 25 (tag jdk-25-ga),
 * src/jdk.jfr/share/conf/jfr/default.jfc and profile.jfc. A compilation starts when a compiler thread takes the method
 * (compileBroker.cpp), and jdk.SafepointBegin times only the arrival of the threads.
 */
const LIMIT_MS: Record<JfrName, Record<Exclude<Recording, 'all'>, number | null>> = {
  'jdk.SafepointBegin': { default: 10, profile: 0 },
  'jdk.GCPhasePause': { default: 0, profile: 0 },
  'jdk.GCPhaseConcurrent': { default: 0, profile: 0 },
  'jdk.ZAllocationStall': { default: 0, profile: 0 },
  'jdk.Compilation': { default: 1000, profile: 100 },
  'jdk.Deoptimization': { default: 0, profile: 0 },
  'jdk.ClassLoad': { default: null, profile: null },
};

/** Float error of run times: a compilation of exactly the limit must not fall short of it. */
const TOLERANCE_MS = 1e-6;

export type NotRecorded = { why: 'off' } | { why: 'short'; limitMs: number };

/** null when `rec` would record the event. */
export function notRecorded(e: JfrEvent, rec: Recording): NotRecorded | null {
  if (rec === 'all') return null;
  const limitMs = LIMIT_MS[e.name][rec];
  if (limitMs === null) return { why: 'off' };
  return e.end - e.start < limitMs - TOLERANCE_MS ? { why: 'short', limitMs } : null;
}

export function countRecorded(events: JfrEvent[], rec: Recording): { recorded: number; left: number } {
  const recorded = events.filter((e) => !notRecorded(e, rec)).length;
  return { recorded, left: events.length - recorded };
}
