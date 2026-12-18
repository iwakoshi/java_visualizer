import type { Params } from './types';

export interface HeapLayout {
  heapMb: number; youngMb: number; edenMb: number; survivorMb: number; oldMb: number; regionMb: number;
}

/**
 * Heap sizes of JDK 25 defaults: max heap = 25% of the RAM (MaxRAMPercentage), NewRatio=2, SurvivorRatio=8.
 * Same for every collector. G1 region size: largest power of 2 ≤ heap / 2048, at least 1 MB.
 */
export function heapLayout(p: Pick<Params, 'ramGb'>): HeapLayout {
  const heapMb = p.ramGb * 1024 * 0.25;
  const youngMb = heapMb / 3;
  const regionMb = Math.max(1, 2 ** Math.floor(Math.log2(heapMb / 2048)));
  return { heapMb, youngMb, edenMb: youngMb * 0.8, survivorMb: youngMb * 0.1, oldMb: heapMb - youngMb, regionMb };
}
