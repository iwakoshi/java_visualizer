import * as C from './constants';
import { heapLayout } from './heap';
import { cacheAccepted } from './lanes';
import type { Collector, EventKind, GcStep, HeapSample, LaneId, Params, TimelineEvent } from './types';
import { activeProcessorCount, gcThreadCounts } from '../flags/rules';

export type { GcStep, HeapSample };
export interface GcModel {
  /**
   * Ms the app is stopped inside [t, t + SIM_STEP_MS) (GC pauses and ZGC allocation stalls) and the stall part of it,
   * busy concurrent threads in that step (time-weighted average over the step; a ZGC old and young cycle running at
   * once add up), barrier cost of the collector (0 Serial/Parallel).
   */
  step(t: number): GcStep;
  /** Adds `mb` allocated during the step that starts at t; collections it triggers start at t + SIM_STEP_MS. */
  allocate(t: number, mb: number): void;
  heap(): HeapSample;
  /** Run phase, block 'memory', sorted by t. */
  events: TimelineEvent[];
}

interface Interval { start: number; end: number; threads: number }

/** Startup allocation of a lane (moved from memory.ts): a rejected AOT cache starts like the traditional lane. */
export function startAllocMb(lane: LaneId, p: Params): number {
  const key = lane === 'traditional-aot' && !cacheAccepted(lane, p) ? 'traditional' : lane;
  return C.START_ALLOC_PER_BEAN_MB[key] * p.beans;
}

/** Sum of the overlaps of sorted, non-overlapping intervals with [t0, t1), each weighted by `weight`. */
function overlapSum(list: Interval[], t0: number, t1: number, weight: (i: Interval) => number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].end <= t0) lo = mid + 1; else hi = mid;
  }
  let sum = 0;
  for (let i = lo; i < list.length && list[i].start < t1; i++) {
    const o = Math.min(t1, list[i].end) - Math.max(t0, list[i].start);
    if (o > 0) sum += o * weight(list[i]);
  }
  return sum;
}

/**
 * Stepped GC model of one lane (spec 2026-12-18-gc-phase §6, §7.2). Pure and deterministic: the caller feeds the
 * allocation of each 50 ms step; young collections fire when the eden fills, with Serial/Parallel full GCs, G1
 * concurrent mark + mixed collections, or ZGC concurrent cycles on top. Pauses are laid back to back.
 */
export function createGc(lane: LaneId, collector: Collector, p: Params, startAllocMb: number): GcModel {
  const L = heapLayout(p);
  const cpus = activeProcessorCount(p);
  const counts = gcThreadCounts(collector, cpus);
  /** Threads of a stop-the-world pause: Serial runs it on 1 thread. */
  const stwThreads = collector === 'serial' ? 1 : counts.parallel;
  const stwEff = Math.max(1, Math.min(stwThreads, cpus));
  const conc = Math.max(1, counts.concurrent);
  const ceiling = C.OLD_CEILING_FRACTION * L.oldMb;   // old live converges here, as memory.ts did

  // Seed (§7.2.2): the live share of the startup allocation is in old, the rest in eden up to its size.
  const seedLive = Math.min(ceiling, C.START_LIVE_FRACTION * Math.max(0, startAllocMb));
  let eden = Math.min(L.edenMb, Math.max(0, startAllocMb) - C.START_LIVE_FRACTION * Math.max(0, startAllocMb));
  let surv = 0;
  let old = seedLive;
  let oldLive = seedLive;
  let allocated = eden + old;
  let youngGcs = 0, fullGcs = 0, mixedGcs = 0, concurrentCycles = 0;

  const events: TimelineEvent[] = [];
  const pauses: Interval[] = [];
  const stalls: Interval[] = [];       // ZGC allocation stalls: also in `pauses` (the app stops), kept apart for stalledMs
  const windows: Interval[] = [];      // concurrent work: G1 marks, ZGC young cycles (sorted, non-overlapping: see window())
  /**
   * ZGC old cycles, a queue of their own: generational ZGC collects the old generation independently of the young one
   * (JEP 439), so young cycles keep running while an old cycle marks. One shared queue would hold every young cycle
   * behind a multi-second old mark and stall the app for it.
   */
  const oldWindows: Interval[] = [];
  let cursor = 0;                      // end of the last pause
  let markEnd = -Infinity;             // G1: end of the last concurrent mark
  let mixedLeft = 0;                   // G1: mixed collections still due after the mark
  let mixedQuota = 0;                  // G1: dead old each mixed frees

  const EPS = 1e-9;
  /** A GC pause also carries its safepoint part; a stall or a concurrent mark has none. */
  const emit = (t: number, kind: EventKind, data: TimelineEvent['data']) => {
    const safepoint: TimelineEvent['data'] = data.pause === true ? { safepointMs: C.SAFEPOINT_MS[collector] } : {};
    events.push({ lane, phase: 'run', t, kind, block: 'memory', data: { collector, ...data, ...safepoint } });
  };

  const pause = (at: number, ms: number): number => {
    const start = Math.max(at, cursor);
    pauses.push({ start, end: start + ms, threads: stwThreads });
    cursor = start + ms;
    return start;
  };
  /**
   * ZGC allocation stall (residual finding after the final review). After a cycle is queued in `list`, the concurrent
   * work still pending there past the end of the last pause may not exceed max(the cycle's own work,
   * ZGC_STALL_BACKLOG_MS). A real ZGC that cannot keep up stalls the allocating threads until it catches up (JDK log
   * "Allocation Stall"); here the app stops for the excess, laid after the pause like any stop, while the concurrent
   * threads keep draining the queue, so the backlog ends the stall at its bound. The stall is not a GC pause: its event
   * has `pause: false`.
   */
  const stall = (ms: number, list: Interval[]) => {
    const pending = list[list.length - 1].end - cursor;
    const excess = pending - Math.max(ms, C.ZGC_STALL_BACKLOG_MS);
    if (!(excess > EPS)) return;
    const start = pause(cursor, excess);
    stalls.push({ start, end: start + excess, threads: conc });
    emit(start, 'gc.stall', { pause: false, durationMs: excess, freedMb: 0, promotedMb: 0, threads: conc, backlogMs: pending });
  };
  /**
   * Concurrent work triggered at `at`, `ms` long on the concurrent threads; returns where it runs from. A cycle that
   * lands inside the busy window still open is queued behind it (the window grows by the cycle's own work), so the
   * thread-ms of every cycle are kept (the list stays sorted and non-overlapping). Its pause, and so its event, stay at
   * the trigger: events never drift behind the allocation that triggered them.
   */
  const window = (at: number, ms: number, list: Interval[] = windows): number => {
    const last = list[list.length - 1];
    if (last && at <= last.end) {
      const from = last.end;
      last.end += ms;
      return from;
    }
    list.push({ start: at, end: at + ms, threads: conc });
    return at;
  };

  /** Promoted bytes split into live and dead: the live share shrinks as old live nears its ceiling. */
  const promote = (mb: number) => {
    const live = mb * Math.max(0, 1 - oldLive / ceiling);
    old += mb;
    oldLive += live;
  };

  const full = (at: number) => {
    const ms = C.FULL_BASE_MS + (old * C.COMPACT_MS_PER_MB) / stwEff;
    const freed = old - oldLive;
    old = oldLive;
    fullGcs++;
    emit(pause(at, ms), 'gc.full', { pause: true, durationMs: ms, freedMb: freed, promotedMb: 0, threads: stwThreads });
  };

  const zgcOld = (at: number) => {
    const concurrentMs = Math.max(C.ZGC_PAUSE_MS, (C.MARK_MS_PER_MB * old) / conc);
    const freed = old - oldLive;
    old = oldLive;
    concurrentCycles++;
    const start = pause(at, C.ZGC_PAUSE_MS);
    const concurrentFrom = window(start, concurrentMs, oldWindows);
    emit(start, 'gc.concurrent', { cycle: 'old', pause: true, durationMs: C.ZGC_PAUSE_MS, freedMb: freed, promotedMb: 0, threads: conc, concurrentMs, concurrentFrom });
    stall(concurrentMs, oldWindows);
  };

  const tooFullOld = () => old > C.FULL_GC_OLD_FRACTION * L.oldMb;

  /** Survivor copy and promotion of a young collection, shared by every collector. */
  const evacuate = () => {
    const edenBefore = eden;
    const prevSurv = surv;
    const edenSurv = C.SURVIVE_FRACTION * eden;
    const newSurv = Math.min(L.survivorMb, edenSurv);
    const promoted = edenSurv - newSurv + C.TENURE_FRACTION * prevSurv;
    return { edenBefore, prevSurv, newSurv, promoted, copied: newSurv + promoted };
  };

  const young = (at: number) => {
    let ev = evacuate();
    if (collector === 'zgc') {
      if (old + ev.promoted > L.oldMb) { zgcOld(at); ev = evacuate(); }
      eden = 0;
      surv = ev.newSurv;
      promote(ev.promoted);
      youngGcs++;
      concurrentCycles++;
      const concurrentMs = C.ZGC_YOUNG_BASE_MS + (C.ZGC_YOUNG_MS_PER_MB * ev.edenBefore) / conc;
      const freed = ev.edenBefore + ev.prevSurv - ev.newSurv - ev.promoted;
      const start = pause(at, C.ZGC_PAUSE_MS);
      const concurrentFrom = window(start, concurrentMs);
      emit(start, 'gc.concurrent', { cycle: 'young', pause: true, durationMs: C.ZGC_PAUSE_MS, freedMb: freed, promotedMb: ev.promoted, threads: conc, concurrentMs, concurrentFrom });
      stall(concurrentMs, windows);
      if (tooFullOld()) zgcOld(cursor);
      return;
    }

    // Promotion that would overflow old: Serial/Parallel do a full GC first; G1 evacuates all dead old in this pause.
    let forceMixed = false;
    if (old + ev.promoted > L.oldMb) {
      if (collector === 'g1') forceMixed = true;
      else full(at);
    }
    const start = Math.max(at, cursor);
    const mixed = collector === 'g1' && (forceMixed || (mixedLeft > 0 && start >= markEnd));
    if (mixed && !forceMixed && mixedLeft === C.MIXED_COUNT) mixedQuota = (old - oldLive) / C.MIXED_COUNT;

    eden = 0;
    surv = ev.newSurv;
    promote(ev.promoted);
    let oldFreed = 0;
    if (mixed) {
      oldFreed = forceMixed ? old - oldLive : Math.min(mixedQuota, old - oldLive);
      old -= oldFreed;
      if (!forceMixed) mixedLeft--;
      mixedGcs++;
    } else youngGcs++;

    const ms = C.YOUNG_BASE_MS + (ev.copied * C.COPY_MS_PER_MB) / stwEff + (oldFreed * C.MIXED_MS_PER_MB) / stwEff;
    const freed = ev.edenBefore + ev.prevSurv - ev.newSurv - ev.promoted + oldFreed;
    emit(pause(start, ms), mixed ? 'gc.mixed' : 'gc.young', { pause: true, durationMs: ms, freedMb: freed, promotedMb: ev.promoted, threads: stwThreads });

    if (collector !== 'g1') {
      if (tooFullOld()) full(cursor);
    } else if (mixedLeft === 0 && cursor >= markEnd && old > C.G1_IHOP_FRACTION * L.heapMb) {
      // IHOP passed: concurrent mark right after this pause, then MIXED_COUNT mixed collections.
      const markMs = (C.MARK_MS_PER_MB * old) / conc;
      const markStart = window(cursor, markMs);
      markEnd = markStart + markMs;
      mixedLeft = C.MIXED_COUNT;
      concurrentCycles++;
      emit(markStart, 'gc.concurrent', { cycle: 'mark', pause: false, durationMs: markMs, freedMb: 0, promotedMb: 0, threads: conc, concurrentFrom: markStart });
    }
  };

  return {
    events,
    allocate(t, mb) {
      if (!(mb > 0)) return;
      allocated += mb;
      let rest = mb;
      while (rest > 0) {
        const room = L.edenMb - eden;
        if (rest < room - EPS) { eden += rest; return; }
        const take = Math.min(rest, room);
        eden += take;
        rest -= take;
        young(t + C.SIM_STEP_MS);
      }
    },
    step(t) {
      const t1 = t + C.SIM_STEP_MS;
      return {
        pausedMs: overlapSum(pauses, t, t1, () => 1),
        stalledMs: overlapSum(stalls, t, t1, () => 1),
        concurrentThreads: (overlapSum(windows, t, t1, (w) => w.threads) + overlapSum(oldWindows, t, t1, (w) => w.threads)) / C.SIM_STEP_MS,
        barrier: C.BARRIER[collector],
      };
    },
    heap: () => ({ edenMb: eden, survivorMb: surv, oldMb: old, oldLiveMb: oldLive, youngGcs, fullGcs, mixedGcs, concurrentCycles, allocatedMb: allocated }),
  };
}
