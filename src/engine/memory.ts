import * as C from './constants';
import { heapLayout } from './heap';
import { cacheAccepted } from './lanes';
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

/** Requests served in each sample's step, and their running sum before it (requests, not req/s). */
interface Served { perSec: number[]; before: number[] }
const servedCache = new WeakMap<LaneTimeline, Served>();

function served(lane: LaneTimeline, load: number): Served {
  const hit = servedCache.get(lane);
  if (hit) return hit;
  const perSec = lane.samples.map((x) => (x.t >= lane.readyMs ? Math.min(load, x.rps) : 0));
  const before: number[] = [];
  let sum = 0;
  perSec.forEach((r, i) => { before.push(sum); sum += r * ((lane.samples[i + 1]?.t ?? lane.samples[i].t + C.SIM_STEP_MS) - lane.samples[i].t) / 1000; });
  const out = { perSec, before };
  servedCache.set(lane, out);
  return out;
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
 * Memory of one lane at run ms `simMs` (spec 2026-12-17-memory-map §6): metaspace from the classes loaded so far,
 * code cache from the JIT events and the sample's tiers, heap as a simplified young-collection sawtooth.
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

  const startKey = lane.lane === 'traditional-aot' && !cacheAccepted(lane.lane, p) ? 'traditional' : lane.lane;
  const startTotal = C.START_ALLOC_PER_BEAN_MB[startKey] * p.beans;
  const startSoFar = lane.readyMs > 0 ? startTotal * Math.min(1, Math.max(0, simMs / lane.readyMs)) : startTotal;
  const sv = served(lane, p.load);
  const requests = sv.before[si] + sv.perSec[si] * Math.max(0, simMs - sample.t) / 1000;
  const allocatedMb = startSoFar + (requests * C.ALLOC_PER_REQUEST_KB) / 1024;
  const hl = heapLayout(p);
  const youngGcs = Math.floor(allocatedMb / hl.edenMb);
  const ceiling = C.OLD_CEILING_FRACTION * hl.oldMb;
  const startOld = Math.min(ceiling, C.START_LIVE_FRACTION * startSoFar);

  return {
    metaspaceMb,
    codeCache: native ? null : codeCache(lane, s, p, simMs, sample),
    heap: {
      edenMb: allocatedMb - youngGcs * hl.edenMb,
      survivorMb: youngGcs > 0 ? C.SURVIVOR_FILL * hl.survivorMb : 0,
      oldMb: startOld + (ceiling - startOld) * (1 - Math.exp(-youngGcs / C.OLD_GC_SCALE)),
      imageHeapMb: native ? C.IMAGE_HEAP_BASE_MB + C.IMAGE_HEAP_PER_BEAN_MB * p.beans : null,
      youngGcs,
      allocatedMb,
      gcIntervalMs: sv.perSec[si] > 0 ? (hl.edenMb / ((sv.perSec[si] * C.ALLOC_PER_REQUEST_KB) / 1024)) * 1000 : null,
    },
  };
}
