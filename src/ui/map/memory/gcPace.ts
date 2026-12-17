import { toStory } from '../../../engine/timescale';
import type { MemoryState, Timeline } from '../../../engine/types';

/** Below this many story ms between young collections (at 1x), the eden bar is held instead of animated. */
export const FAST_GC_STORY_MS = 400;

/** Story ms between two young collections at the current rate, or null while no request allocates. */
export function gcStoryGap(heap: MemoryState['heap'] | undefined, simMs: number, tl: Timeline): number | null {
  if (heap?.gcIntervalMs == null) return null;
  return toStory('run', simMs + heap.gcIntervalMs, tl) - toStory('run', simMs, tl);
}

export const isFastGc = (gap: number | null): boolean => gap !== null && gap < FAST_GC_STORY_MS;
