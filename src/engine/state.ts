import { PAUSE_DISPLAY_FLOOR, PAUSE_MIN_STORY_MS, SAFEPOINT_STORY_MS } from './constants';
import { gcSummary, stopsApp } from './gcSummary';
import { memoryAt } from './memory';
import { activeProcessorCount, ciCompilerCount } from '../flags/rules';
import { inFlight, mountedWithoutWait, runnableThreads, sampleThreads } from './threads';
import { STORY_TOTAL_MS, toSim, toStory } from './timescale';
import type { GcState, LaneId, LaneTimeline, Params, Phase, Scenario, SimState, TimelineEvent, Timeline } from './types';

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
type Window = { start: number; end: number; threads: number };
/** `windows`: one merged list per concurrent queue of gc.ts (ZGC old cycles run in their own, next to the young ones). */
interface GcSpans { pauses: GcSpan[]; windows: Window[][] }
const spanCache = new WeakMap<LaneTimeline, GcSpans>();

/** Sorted concurrent windows merged where they touch. */
function merged(raw: Window[]): Window[] {
  const out: Window[] = [];
  for (const w of [...raw].sort((x, y) => x.start - y.start)) {
    const last = out[out.length - 1];
    if (last && w.start <= last.end) { last.end = Math.max(last.end, w.end); last.threads = Math.max(last.threads, w.threads); }
    else out.push({ ...w });
  }
  return out;
}

/**
 * Pauses (every gc.* event with `pause`, and ZGC allocation stalls: the workers stop too) and concurrent windows
 * (G1 marks: [t, t + durationMs); ZGC cycles: [concurrentFrom, concurrentFrom + concurrentMs), where gc.ts queued the
 * cycle's work), merged where they touch, per queue: ZGC old cycles apart from the rest, as in gc.ts. All sorted by
 * start; pauses never overlap (gc.ts lays them back to back).
 */
function gcSpans(lane: LaneTimeline): GcSpans {
  const hit = spanCache.get(lane);
  if (hit) return hit;
  const gc = lane.events.filter((e) => e.phase === 'run' && e.kind.startsWith('gc.'));
  const pauses = gc.filter(stopsApp)
    .map((e) => ({ start: e.t, end: e.t + Number(e.data.durationMs), event: e }));
  const cycles = gc.filter((e) => e.kind === 'gc.concurrent');
  const span = (e: TimelineEvent): Window => {
    const start = Number(e.data.concurrentFrom ?? e.t);
    return { start, end: start + Number(e.data.concurrentMs ?? e.data.durationMs), threads: Number(e.data.threads) };
  };
  const zgcOld = (e: TimelineEvent) => e.data.collector === 'zgc' && e.data.cycle === 'old';
  const out = { pauses, windows: [merged(cycles.filter((e) => !zgcOld(e)).map(span)), merged(cycles.filter(zgcOld).map(span))] };
  spanCache.set(lane, out);
  return out;
}

/** A pause shown on screen: [from, until) in story ms. */
interface ShownPause { from: number; until: number; stretched: boolean; skipped: number; event: TimelineEvent }
const shownCache = new WeakMap<LaneTimeline, ShownPause[]>();

/**
 * Pauses shown on screen (GC pauses and ZGC allocation stalls). Each shown pause lasts max(its real story length, PAUSE_MIN_STORY_MS); shown back to back
 * they would fill the story for every collector. So they are thinned: with f = the lane's real paused share of the run
 * (gcSummary, stalls included), clamped to [PAUSE_DISPLAY_FLOOR, 1], a pause is shown only if it starts at least
 * PAUSE_MIN_STORY_MS × (1 − f) / f after the end of the previous shown one, so the shown share tracks f. Full GCs take
 * precedence: they only wait out that gap after the previous shown full GC (not after shorter pauses), and cut short a
 * window they overlap. (Showing every full GC would put Parallel, with ~44 full GCs × 300 story ms, on screen ~48% of
 * the run, above Serial.) Skipped pauses are counted on the next shown one.
 */
function shownPauses(lane: LaneTimeline, tl: Timeline): ShownPause[] {
  const hit = shownCache.get(lane);
  if (hit) return hit;
  const sum = gcSummary(lane);
  const f = Math.min(1, Math.max(PAUSE_DISPLAY_FLOOR, (sum.pausedPct + sum.stalledPct) / 100));
  const gap = (PAUSE_MIN_STORY_MS * (1 - f)) / f;
  const out: ShownPause[] = [];
  let skipped = 0;
  let lastFullUntil = -Infinity;
  for (const p of gcSpans(lane).pauses) {
    const from = toStory('run', p.start, tl);
    const prev = out[out.length - 1];
    const full = p.event.kind === 'gc.full';
    // a full GC skips the gap after shorter pauses, but not the gap after the previous shown full GC
    const after = full ? lastFullUntil : (prev?.until ?? -Infinity);
    if (from < after + gap) { skipped++; continue; }
    if (prev && prev.until > from) prev.until = from;
    const real = toStory('run', p.end, tl);
    const min = from + PAUSE_MIN_STORY_MS;
    out.push({ from, until: Math.max(real, min), stretched: real < min, skipped, event: p.event });
    if (full) lastFullUntil = Math.max(real, min);
    skipped = 0;
  }
  shownCache.set(lane, out);
  return out;
}

/**
 * How far the app threads are in reaching the safepoint of a shown pause, 0..1; 1 once stopped. The arriving stage takes
 * the first third of the shown pause, SAFEPOINT_STORY_MS at most. An allocation stall is not a safepoint: always 1.
 */
function arrivalAt(x: ShownPause, storyMs: number): number {
  if (x.event.data.safepointMs === undefined) return 1;
  return Math.min(1, (storyMs - x.from) / Math.min(SAFEPOINT_STORY_MS, (x.until - x.from) / 3));
}

/** What gcAt returns. */
interface GcNow { gc: GcState; pauseThreads: number; arrival: number; since: { storyMs: number; simMs: number } | null }

/**
 * GC at story ms `storyMs` (run phase, run ms `simMs`): the shown pause covering it, with its GC threads and the arrival
 * of the app threads at the safepoint (see arrivalAt), and the concurrent window at simMs. `since`: when the shown
 * pause started, null outside one.
 */
function gcAt(lane: LaneTimeline, tl: Timeline, storyMs: number, simMs: number, running: boolean): GcNow {
  const gc: GcState = { collector: lane.collector, pause: null, concurrentThreads: 0 };
  let pauseThreads = 0;
  let arrival = 1;
  let since: GcNow['since'] = null;
  if (!running) return { gc, pauseThreads, arrival, since };
  const shown = shownPauses(lane, tl);
  const i = countWhile(shown, (x) => x.from <= storyMs) - 1;
  if (i >= 0 && storyMs < shown[i].until) {
    const x = shown[i];
    const { durationMs, safepointMs } = x.event.data;
    arrival = arrivalAt(x, storyMs);
    since = { storyMs: x.from, simMs: x.event.t };
    gc.pause = {
      kind: x.event.kind, durationMs: Number(durationMs), stretched: x.stretched, skipped: x.skipped,
      stage: arrival < 1 ? 'arriving' : 'stopped', safepointMs: safepointMs === undefined ? null : Number(safepointMs),
    };
    pauseThreads = Number(x.event.data.threads);
  }
  // a ZGC old cycle and a young one running at once add up, as in the engine's step
  for (const windows of gcSpans(lane).windows) {
    const wi = countWhile(windows, (w) => w.start <= simMs) - 1;
    if (wi >= 0 && simMs < windows[wi].end) gc.concurrentThreads += windows[wi].threads;
  }
  return { gc, pauseThreads, arrival, since };
}

/** The app side of a lane: its threads before any core is claimed, and the requests in flight. */
interface AppSide { app: Thread[]; flight: LaneState['flight'] }

/**
 * App threads at story ms `storyMs`, run ms `simMs`. Platform threads without a wait, or a lane still starting: a fixed
 * list of workers. Platform with a wait: only the workers with something to run. Virtual: one carrier per active CPU,
 * the busy ones with a virtual thread mounted, the rest idle. With the CPU as the limit, that is one per active CPU.
 */
function appSide(lane: LaneTimeline, p: Params, ready: boolean, storyMs: number, simMs: number): AppSide {
  const apc = activeProcessorCount(p);
  const worker = (name: string): Thread => ({ name, kind: 'app', core: null });
  if (!ready || (p.threads === 'platform' && p.ioMs === 0)) {
    return { app: Array.from({ length: Math.min(apc * 2, 8) }, (_, i) => worker(`worker-${i + 1}`)), flight: null };
  }
  let busy: string[];
  let flight: AppSide['flight'] = null;
  if (p.ioMs === 0) busy = mountedWithoutWait(apc, storyMs);
  else {
    // the lane may get ready inside a step: until the next sample, use the first one with a served rate
    const at = Math.max(countWhile(lane.samples, (x) => x.t <= simMs) - 1, countWhile(lane.samples, (x) => x.t < lane.readyMs));
    const f = inFlight(p, lane.samples[Math.min(at, lane.samples.length - 1)]);
    const drawn = sampleThreads(f, p.threads, storyMs, runnableThreads(p, f));
    busy = drawn.onCpu;
    flight = { ...f, threads: p.threads, sample: drawn.sample };
  }
  if (p.threads === 'platform') return { app: busy.map(worker), flight };
  const app = Array.from({ length: apc }, (_, i): Thread => {
    const carrier = worker(`ForkJoinPool-1-worker-${i + 1}`);
    return i < busy.length ? { ...carrier, mounted: busy[i] } : { ...carrier, idle: true };
  });
  return { app, flight };
}

/**
 * Threads of a lane and the cores they hold. Order of claim: GC threads of a pause (workers stopped, never on a core),
 * then busy compiler threads, then concurrent GC threads, then workers. While the workers are still reaching the
 * safepoint (`arrival` < 1), the pause's GC threads have not started: the cores are claimed as outside a pause, and the
 * workers leave theirs one by one. `app` comes from appSide; its idle carriers claim no core and do not stop.
 */
function threadsFor(lane: LaneId, tl: Timeline, app: Thread[], busy: number, { gc, pauseThreads, arrival }: GcNow): Thread[] {
  const apc = activeProcessorCount(tl.params);
  let core = 0;
  const claim = (t: Thread) => { if (core < apc) t.core = core++; return t; };

  const stopped = gc.pause?.stage === 'stopped';
  const stw: Thread[] = [];
  if (stopped) {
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
  if (gc.concurrentThreads > 0 && !(stopped && gc.collector === 'zgc')) {
    const prefix = gc.collector === 'zgc' ? 'ZWorker#' : 'G1 Conc#';
    for (let i = 0; i < gc.concurrentThreads; i++) conc.push(claim({ name: `${prefix}${i}`, kind: 'gc', core: null }));
  }
  const running = app.filter((t) => !t.idle);
  if (!stopped) running.forEach(claim);
  if (gc.pause) {
    const n = stopped ? running.length : Math.floor(arrival * (running.length + 1));
    for (const t of running.slice(0, n)) { t.core = null; t.paused = true; }
  }
  return [...app, ...stw, ...jit, ...conc];
}

/** The state of every lane at a story time; each lane's is computed when first read (it may have to run the lane). */
export function stateAt(tl: Timeline, s: Scenario, storyMs: number): SimState {
  const ms = Math.min(STORY_TOTAL_MS, Math.max(0, storyMs));
  const { phase, simMs } = toSim(ms, tl);
  const rank = (e: TimelineEvent) => (e.phase === 'build' ? 0 : 1);
  const now = phase === 'build' ? 0 : 1;

  const laneState = (lane: LaneTimeline): LaneState => {
    const sampleMs = phase === 'build' ? 0 : simMs;   // samples are on the run clock
    const si = Math.max(0, countWhile(lane.samples, (x) => x.t <= sampleMs) - 1);
    const sample = lane.samples[si];
    const reached = countWhile(lane.events, (e) => rank(e) < now || (rank(e) === now && e.t <= simMs));
    const running = phase === 'run';
    const ready = running && simMs >= lane.readyMs;
    const gcNow = gcAt(lane, tl, ms, simMs, running);
    // a shown pause holds the app side at its start: the same threads arrive at the safepoint and wait there
    const { app, flight } = appSide(lane, tl.params, ready, gcNow.since?.storyMs ?? ms, gcNow.since?.simMs ?? simMs);
    return {
      activeSegment: activeSegment(lane, phase, simMs),
      loadedClasses: lane.events.slice(0, reached)
        .filter((e) => e.kind === 'cl.load').map((e) => String(e.data.class)),
      methods: sample.methods.map((m) => ({ ...m })),
      rps: running ? sample.rps : 0,
      ready,
      threads: running ? threadsFor(lane.lane, tl, app, sample.compilingThreads, gcNow) : [],
      flight,
      lastEvents: lane.events.slice(Math.max(0, reached - 5), reached),
      memory: running ? memoryAt(lane, s, tl.params, simMs) : null,
      gc: gcNow.gc,
    };
  };
  const lanes = {} as SimState['lanes'];
  for (const lane of tl.lanes) {
    let state: LaneState | null = null;
    Object.defineProperty(lanes, lane.lane, { enumerable: true, get: () => (state ??= laneState(lane)) });
  }
  return { storyMs: ms, phase, simMs, lanes };
}
