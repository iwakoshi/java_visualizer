import * as C from './constants';
import { heapLayout } from './heap';
import { cacheAccepted } from './lanes';
import type { Collector, EventKind, LaneId, Params, TimelineEvent } from './types';
import { activeProcessorCount, gcThreadCounts } from '../flags/rules';

/** Heap occupancy and collection counts after the allocations fed so far. */
export interface HeapSample {
  edenMb: number; survivorMb: number; oldMb: number; oldLiveMb: number;
  /** Young collections: `gc.young`, plus ZGC young cycles. Mixed collections count only in `mixedGcs`. */
  youngGcs: number; fullGcs: number; mixedGcs: number;
  /** Every `gc.concurrent` event: G1 marks and ZGC cycles. */
  concurrentCycles: number;
  /** Heap content seeded at readyMs plus every MB allocated since: equals eden + survivor + old + Σ freedMb (rule 9). */
  allocatedMb: number;
}
export interface GcStep { pausedMs: number; concurrentThreads: number; barrier: number }
export interface GcModel {
  /**
   * Pause ms inside [t, t + SIM_STEP_MS), busy concurrent threads in that step (time-weighted average over the step),
   * barrier cost of the collector (0 Serial/Parallel).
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
  const windows: Interval[] = [];      // concurrent work: G1 marks, ZGC cycles (never overlapping: a new one waits)
  let cursor = 0;                      // end of the last pause
  let markEnd = -Infinity;             // G1: end of the last concurrent mark
  let mixedLeft = 0;                   // G1: mixed collections still due after the mark
  let mixedQuota = 0;                  // G1: dead old each mixed frees

  const emit = (t: number, kind: EventKind, data: TimelineEvent['data']) =>
    events.push({ lane, phase: 'run', t, kind, block: 'memory', data: { collector, ...data } });

  const pause = (at: number, ms: number): number => {
    const start = Math.max(at, cursor);
    pauses.push({ start, end: start + ms, threads: stwThreads });
    cursor = start + ms;
    return start;
  };
  const window = (at: number, ms: number): number => {
    const start = Math.max(at, windows.length ? windows[windows.length - 1].end : -Infinity);
    windows.push({ start, end: start + ms, threads: conc });
    return start;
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
    const start = pause(window(Math.max(at, cursor), concurrentMs), C.ZGC_PAUSE_MS);
    emit(start, 'gc.concurrent', { cycle: 'old', pause: true, durationMs: C.ZGC_PAUSE_MS, freedMb: freed, promotedMb: 0, threads: conc, concurrentMs });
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
      const concurrentMs = Math.max(C.ZGC_PAUSE_MS, (C.ZGC_YOUNG_MS_PER_MB * ev.edenBefore) / conc);
      const freed = ev.edenBefore + ev.prevSurv - ev.newSurv - ev.promoted;
      const start = pause(window(Math.max(at, cursor), concurrentMs), C.ZGC_PAUSE_MS);
      emit(start, 'gc.concurrent', { cycle: 'young', pause: true, durationMs: C.ZGC_PAUSE_MS, freedMb: freed, promotedMb: ev.promoted, threads: conc, concurrentMs });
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
      emit(markStart, 'gc.concurrent', { cycle: 'mark', pause: false, durationMs: markMs, freedMb: 0, promotedMb: 0, threads: conc });
    }
  };

  const EPS = 1e-9;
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
        concurrentThreads: overlapSum(windows, t, t1, (w) => w.threads) / C.SIM_STEP_MS,
        barrier: C.BARRIER[collector],
      };
    },
    heap: () => ({ edenMb: eden, survivorMb: surv, oldMb: old, oldLiveMb: oldLive, youngGcs, fullGcs, mixedGcs, concurrentCycles, allocatedMb: allocated }),
  };
}
