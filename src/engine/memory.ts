import * as C from './constants';
import { heapLayout } from './heap';
import type { CodeBlob, CodeSegment, LaneSample, LaneTimeline, MemoryState, Params, Scenario } from './types';

type CompiledTier = 1 | 2 | 3 | 4;
type JitSegment = CodeBlob['segment'];

/** Code cache segment of each compiled tier: C1 with profiling (2, 3) → profiled; C1 without it (1) and C2 (4) → non-profiled. */
export const SEGMENT_OF: Record<CompiledTier, JitSegment> = { 1: 'non-profiled', 2: 'profiled', 3: 'profiled', 4: 'non-profiled' };

const isCompiled = (tier: unknown): tier is CompiledTier => tier === 1 || tier === 2 || tier === 3 || tier === 4;

/** Index of the last sample with t ≤ simMs (0 when none). */
function sampleIndex(samples: LaneSample[], simMs: number): number {
  let lo = 0;
  let hi = samples.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].t <= simMs) lo = mid + 1; else hi = mid;
  }
  return Math.max(0, lo - 1);
}

function codeCache(lane: LaneTimeline, s: Scenario, p: Params, simMs: number, sample: LaneSample): NonNullable<MemoryState['codeCache']> {
  const hot = new Set(s.hotMethods.map((h) => h.id));
  const blobs: { blob: CodeBlob; discardedAt: number | null }[] = [];
  const live = new Map<string, (typeof blobs)[number]>();
  const discard = (method: string, t: number) => {
    const b = live.get(method);
    if (!b) return;
    b.blob.discarded = true;
    b.discardedAt = t;
    live.delete(method);
  };
  for (const e of lane.events) {
    if (e.phase !== 'run') continue;
    if (e.t > simMs) break;
    const method = String(e.data.method);
    if (!hot.has(method)) continue;
    if (e.kind === 'jit.deopt') discard(method, e.t);
    if (e.kind === 'jit.compiled' && isCompiled(e.data.tier)) {
      discard(method, e.t);
      const b = { blob: { method, tier: e.data.tier, segment: SEGMENT_OF[e.data.tier], discarded: false }, discardedAt: null };
      blobs.push(b);
      live.set(method, b);
    }
  }
  const shown = blobs.filter((b) => b.discardedAt === null || simMs - b.discardedAt <= C.CODE_DISCARD_VISIBLE_MS).map((b) => b.blob);

  const others: Record<JitSegment, number> = { profiled: 0, 'non-profiled': 0 };
  const kb: Record<JitSegment, number> = { profiled: 0, 'non-profiled': 0 };
  for (const m of sample.methods) {
    if (hot.has(m.id) || !isCompiled(m.tier)) continue;
    others[SEGMENT_OF[m.tier]]++;
    kb[SEGMENT_OF[m.tier]] += C.CODE_BLOB_KB[m.tier];
  }
  shown.forEach((b) => { kb[b.segment] += C.CODE_BLOB_KB[b.tier]; });
  const segmented = p.tieredCompilation && p.tieredStopAtLevel === 4;
  const room = C.CODE_CACHE_UNSEGMENTED_MB - C.NON_NMETHODS_USED_MB;
  const usedMb: Record<CodeSegment, number> = segmented
    ? {
      'non-nmethods': C.NON_NMETHODS_USED_MB,
      profiled: Math.min(C.CODE_SEGMENT_MB.profiled, kb.profiled / 1024),
      'non-profiled': Math.min(C.CODE_SEGMENT_MB['non-profiled'], kb['non-profiled'] / 1024),
    }
    // one heap: only tiers 1 and 4 exist, so everything compiled counts as non-profiled
    : { 'non-nmethods': C.NON_NMETHODS_USED_MB, profiled: 0, 'non-profiled': Math.min(room, (kb.profiled + kb['non-profiled']) / 1024) };
  const reservedMb = segmented
    ? C.CODE_SEGMENT_MB['non-nmethods'] + C.CODE_SEGMENT_MB.profiled + C.CODE_SEGMENT_MB['non-profiled']
    : C.CODE_CACHE_UNSEGMENTED_MB;
  return { segmented, reservedMb, usedMb, blobs: shown, others };
}

/**
 * Memory of one lane at run ms `simMs` (spec 2026-12-17-memory-map §6, 2026-12-18-gc-phase §7.2.1): metaspace from
 * the classes loaded so far, code cache from the JIT events and the sample's tiers, heap from the GC model's sample
 * at the start of the step, with the step's allocation so far added to eden (capped at its size).
 */
export function memoryAt(lane: LaneTimeline, s: Scenario, p: Params, simMs: number): MemoryState {
  const native = lane.lane === 'native';
  const si = sampleIndex(lane.samples, simMs);
  const sample = lane.samples[si];

  let metaspaceMb: number | null = null;
  if (!native) {
    const loaded = lane.events.filter((e) => e.phase === 'run' && e.kind === 'cl.load' && e.t <= simMs).length;
    metaspaceMb = C.METASPACE_BASE_MB + C.METASPACE_PER_BEAN_MB * p.beans * (loaded / Math.max(1, s.classes.length));
  }

  const layout = heapLayout(p);
  // served = min(load, capacity) drives the allocation (throughput.ts); nothing is served before readyMs
  const served = sample.t >= lane.readyMs ? Math.min(p.load, sample.rps) : 0;
  const mbPerSec = (served * C.ALLOC_PER_REQUEST_KB) / 1024;
  const stepMb = (mbPerSec * Math.min(C.SIM_STEP_MS, Math.max(0, simMs - sample.t))) / 1000;

  return {
    metaspaceMb,
    codeCache: native ? null : codeCache(lane, s, p, simMs, sample),
    heap: {
      ...sample.heap,
      edenMb: Math.min(layout.edenMb, sample.heap.edenMb + stepMb),
      allocatedMb: sample.heap.allocatedMb + stepMb,
      collector: lane.collector,
      layout,
      imageHeapMb: native ? C.IMAGE_HEAP_BASE_MB + C.IMAGE_HEAP_PER_BEAN_MB * p.beans : null,
      gcIntervalMs: mbPerSec > 0 ? (layout.edenMb / mbPerSec) * 1000 : null,
    },
  };
}
