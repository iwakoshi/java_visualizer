import { PAUSE_MIN_STORY_MS } from './constants';
import { memoryAt } from './memory';
import { activeProcessorCount, ciCompilerCount } from '../flags/rules';
import { STORY_TOTAL_MS, toSim, toStory } from './timescale';
import type { GcState, LaneId, LaneTimeline, Phase, Scenario, SimState, TimelineEvent, Timeline } from './types';

type LaneState = SimState['lanes'][LaneId];
type Thread = LaneState['threads'][number];

/** Number of leading items for which `before` holds (the list is partitioned by it). */
function countWhile<T>(xs: T[], before: (x: T) => boolean): number {
  let lo = 0;
  let hi = xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (before(xs[mid])) lo = mid + 1; else hi = mid;
  }
  return lo;
}

function activeSegment(lane: LaneTimeline, phase: Phase, simMs: number) {
  const segs = lane.segments.filter((x) => x.phase === phase && x.start <= simMs);
  // the latest-starting segment still open at simMs; the final one also owns its end instant
  for (let i = segs.length - 1; i >= 0; i--) {
    if (simMs < segs[i].end || (phase === 'run' && simMs === segs[i].end && segs[i].label !== undefined)) return segs[i];
  }
  return null;
}

/** A GC pause or concurrent window of a lane, in run ms. */
interface GcSpan { start: number; end: number; event: TimelineEvent }
interface GcSpans { pauses: GcSpan[]; windows: { start: number; end: number; threads: number }[] }
const spanCache = new WeakMap<LaneTimeline, GcSpans>();

/**
 * Pauses (every gc.* event with `pause`) and concurrent windows (G1 marks: [t, t + durationMs); ZGC cycles:
 * [t, t + concurrentMs)), merged where they overlap. Both sorted by start; pauses never overlap (gc.ts lays them back to back).
 */
function gcSpans(lane: LaneTimeline): GcSpans {
  const hit = spanCache.get(lane);
  if (hit) return hit;
  const gc = lane.events.filter((e) => e.phase === 'run' && e.kind.startsWith('gc.'));
  const pauses = gc.filter((e) => e.data.pause === true)
    .map((e) => ({ start: e.t, end: e.t + Number(e.data.durationMs), event: e }));
  const windows: GcSpans['windows'] = [];
  const raw = gc.filter((e) => e.kind === 'gc.concurrent')
    .map((e) => ({ start: e.t, end: e.t + Number(e.data.concurrentMs ?? e.data.durationMs), threads: Number(e.data.threads) }))
    .sort((x, y) => x.start - y.start);
  for (const w of raw) {
    const last = windows[windows.length - 1];
    if (last && w.start <= last.end) { last.end = Math.max(last.end, w.end); last.threads = Math.max(last.threads, w.threads); }
    else windows.push({ ...w });
  }
  const out = { pauses, windows };
  spanCache.set(lane, out);
  return out;
}

/**
 * GC at story ms `storyMs` (run phase, run ms `simMs`). A pause is on screen from story(t) until the later of its real
 * end and story(t) + PAUSE_MIN_STORY_MS. Pauses never overlap in run time, so only the last one started can still run
 * for real; earlier ones can only still be on screen through the minimum. The latest-started match wins.
 */
function gcAt(lane: LaneTimeline, tl: Timeline, storyMs: number, simMs: number, running: boolean): { gc: GcState; pauseThreads: number } {
  const gc: GcState = { collector: lane.collector, pause: null, concurrentThreads: 0 };
  let pauseThreads = 0;
  if (!running) return { gc, pauseThreads };
  const { pauses, windows } = gcSpans(lane);
  const last = countWhile(pauses, (x) => x.start <= simMs) - 1;
  for (let i = last; i >= 0; i--) {
    const from = toStory('run', pauses[i].start, tl);
    const min = from + PAUSE_MIN_STORY_MS;
    if (i < last && min <= storyMs) break;   // earlier pauses started (and ended) even sooner
    const real = toStory('run', pauses[i].end, tl);
    if (storyMs >= from && storyMs < Math.max(real, min)) {
      const e = pauses[i].event;
      gc.pause = { kind: e.kind, durationMs: Number(e.data.durationMs), stretched: real < min };
      pauseThreads = Number(e.data.threads);
      break;
    }
  }
  const wi = countWhile(windows, (w) => w.start <= simMs) - 1;
  if (wi >= 0 && simMs < windows[wi].end) gc.concurrentThreads = windows[wi].threads;
  return { gc, pauseThreads };
}

/**
 * Threads of a lane and the cores they hold. Order of claim: GC threads of a pause (workers stopped, never on a core),
 * then busy compiler threads, then concurrent GC threads, then workers.
 */
function threadsFor(lane: LaneId, tl: Timeline, busy: number, gc: GcState, pauseThreads: number): Thread[] {
  const apc = activeProcessorCount(tl.params);
  const workers = Math.min(apc * 2, 8);
  let core = 0;
  const claim = (t: Thread) => { if (core < apc) t.core = core++; return t; };

  const stw: Thread[] = [];
  if (gc.pause) {
    const name = gc.collector === 'serial' ? () => 'VM Thread' : gc.collector === 'zgc' ? (i: number) => `ZWorker#${i}` : (i: number) => `GC Thread#${i}`;
    const n = gc.collector === 'serial' ? 1 : Math.max(1, pauseThreads);
    for (let i = 0; i < n; i++) stw.push(claim({ name: name(i), kind: 'gc', core: null }));
  }
  const jit: Thread[] = [];
  if (lane !== 'native') {
    const { c1, c2 } = ciCompilerCount(apc, tl.params);
    for (let i = 0; i < c1; i++) jit.push({ name: `C1 CompilerThread${i}`, kind: 'jit-c1', core: null });
    for (let i = 0; i < c2; i++) jit.push({ name: `C2 CompilerThread${i}`, kind: 'jit-c2', core: null });
  }
  // samples only carry a count of busy compiler threads: take the first N of [C1..., C2...]
  jit.slice(0, busy).forEach(claim);
  const conc: Thread[] = [];
  // ZGC's pause runs on the same ZWorker threads as its concurrent cycle: list them once
  if (gc.concurrentThreads > 0 && !(gc.pause && gc.collector === 'zgc')) {
    const prefix = gc.collector === 'zgc' ? 'ZWorker#' : 'G1 Conc#';
    for (let i = 0; i < gc.concurrentThreads; i++) conc.push(claim({ name: `${prefix}${i}`, kind: 'gc', core: null }));
  }
  const app: Thread[] = Array.from({ length: workers }, (_, i): Thread =>
    gc.pause ? { name: `worker-${i + 1}`, kind: 'app', core: null, paused: true } : claim({ name: `worker-${i + 1}`, kind: 'app', core: null }));
  return [...app, ...stw, ...jit, ...conc];
}

export function stateAt(tl: Timeline, s: Scenario, storyMs: number): SimState {
  const ms = Math.min(STORY_TOTAL_MS, Math.max(0, storyMs));
  const { phase, simMs } = toSim(ms, tl);
  const rank = (e: TimelineEvent) => (e.phase === 'build' ? 0 : 1);
  const now = phase === 'build' ? 0 : 1;

  const lanes = {} as SimState['lanes'];
  for (const lane of tl.lanes) {
    const sampleMs = phase === 'build' ? 0 : simMs;   // samples are on the run clock
    const si = Math.max(0, countWhile(lane.samples, (x) => x.t <= sampleMs) - 1);
    const sample = lane.samples[si];
    const reached = countWhile(lane.events, (e) => rank(e) < now || (rank(e) === now && e.t <= simMs));
    const running = phase === 'run';
    const { gc, pauseThreads } = gcAt(lane, tl, ms, simMs, running);
    lanes[lane.lane] = {
      activeSegment: activeSegment(lane, phase, simMs),
      loadedClasses: lane.events.slice(0, reached)
        .filter((e) => e.kind === 'cl.load').map((e) => String(e.data.class)),
      methods: sample.methods.map((m) => ({ ...m })),
      rps: running ? sample.rps : 0,
      ready: running && simMs >= lane.readyMs,
      threads: running ? threadsFor(lane.lane, tl, sample.compilingThreads, gc, pauseThreads) : [],
      lastEvents: lane.events.slice(Math.max(0, reached - 5), reached),
      memory: running ? memoryAt(lane, s, tl.params, simMs) : null,
      gc,
    };
  }
  return { storyMs: ms, phase, simMs, lanes };
}
