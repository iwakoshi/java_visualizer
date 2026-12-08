import { parseConfig, type ViewConfig } from '../../../src/embed/params';
import { simulate } from '../../../src/engine/simulate';
import { stateAt } from '../../../src/engine/state';
import { STORY_TOTAL_MS } from '../../../src/engine/timescale';
import { createClock } from '../../../src/player/clock.svelte';
import { SCENARIOS } from '../../../src/scenarios';
import type { JvContext } from '../../../src/ui/context';

/** A per-test JvContext like App's (reactive config, real timeline), as a context Map for `render`. */
export function jvContext(over: Partial<ViewConfig> = {}): { ctx: JvContext; context: Map<string, unknown> } {
  const config: ViewConfig = $state({ ...parseConfig(new URLSearchParams(), Object.keys(SCENARIOS)), lang: 'pt', ...over });
  const scenario = SCENARIOS[config.scenario];
  const timeline = $derived(simulate(scenario, $state.snapshot(config.params)));
  const clock = createClock({ totalMs: STORY_TOTAL_MS, eventStoryTimes: () => [], initialMs: config.t });
  const ctx: JvContext = {
    clock,
    config,
    scenario,
    get timeline() { return timeline; },
    get state() { return stateAt(timeline, scenario, clock.storyMs); },
    get lang() { return config.lang ?? 'pt'; },
    zoomTo(lane, block) { config.mode = 'map'; config.lane = lane; config.zoom = block; },
  };
  return { ctx, context: new Map<string, unknown>([['jv', ctx]]) };
}
