import type { LaneId, Params } from './types';

/** Every lane, in display order. */
export const ALL_LANES: readonly LaneId[] = ['traditional', 'traditional-aot', 'quarkus-jvm', 'native'];
/** Lanes shown in compare mode when `lanes=` is absent (the v1 trio; the AOT-cache lane is opt-in). */
export const DEFAULT_LANES: readonly LaneId[] = ['traditional', 'quarkus-jvm', 'native'];
/** Lanes that run on the JIT model. */
export const JIT_LANES = ['traditional', 'traditional-aot', 'quarkus-jvm'] as const;
export type JitLane = (typeof JIT_LANES)[number];

/** True when this lane runs with the AOT cache accepted by the JVM (classes and training profiles come from it). */
export const cacheAccepted = (lane: LaneId, p: Pick<Params, 'aotCache'>): boolean =>
  lane === 'traditional-aot' && p.aotCache === 'accepted';
