import type { LaneId, Phase, Timeline } from './types';

export const STORY_BUILD_MS = 8000;
export const STORY_STARTUP_MS = 6000;
export const STORY_RUN_MS = 24000;
export const STORY_TOTAL_MS = STORY_BUILD_MS + STORY_STARTUP_MS + STORY_RUN_MS;

/** Simulated run ms shown in the startup stretch of the story. */
export const STARTUP_SIM_MS = 3000;
const STARTUP_END = STORY_BUILD_MS + STORY_STARTUP_MS;

/** Story time → phase and simulated ms: build linear, startup 0..2s zoomed, then the rest of the run. */
export function toSim(storyMs: number, tl: Timeline): { phase: Phase; simMs: number } {
  if (storyMs < STORY_BUILD_MS) return { phase: 'build', simMs: (storyMs / STORY_BUILD_MS) * tl.maxBuildMs };
  if (storyMs < STARTUP_END) {
    return { phase: 'run', simMs: ((storyMs - STORY_BUILD_MS) / STORY_STARTUP_MS) * STARTUP_SIM_MS };
  }
  return {
    phase: 'run',
    simMs: STARTUP_SIM_MS + ((storyMs - STARTUP_END) / STORY_RUN_MS) * (tl.runEndMs - STARTUP_SIM_MS),
  };
}

/** The timeline with its build stretch scaled to the longest build among `lanes` (all lanes when none match). */
export function withBuildScale(tl: Timeline, lanes: LaneId[]): Timeline {
  const ends = tl.lanes.filter((l) => lanes.includes(l.lane)).map((l) => l.buildEndMs);
  return ends.length ? { ...tl, maxBuildMs: Math.max(...ends) } : tl;
}

/** Inverse of toSim. */
export function toStory(phase: Phase, simMs: number, tl: Timeline): number {
  if (phase === 'build') return (simMs / tl.maxBuildMs) * STORY_BUILD_MS;
  if (simMs <= STARTUP_SIM_MS) return STORY_BUILD_MS + (simMs / STARTUP_SIM_MS) * STORY_STARTUP_MS;
  return STARTUP_END + ((simMs - STARTUP_SIM_MS) / (tl.runEndMs - STARTUP_SIM_MS)) * STORY_RUN_MS;
}
