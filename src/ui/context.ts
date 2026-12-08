import { getContext, setContext } from 'svelte';
import type { ViewConfig } from '../embed/params';
import type { Clock } from '../player/clock.svelte';
import type { BlockId, LaneId, Scenario, SimState, Timeline } from '../engine/types';
import type { Lang } from '../i18n/types';

/** Per-instance app state shared with every UI component (never a module singleton). */
export interface JvContext {
  readonly clock: Clock;
  /** Mutable, deeply reactive view config: components may assign its fields. */
  readonly config: ViewConfig;
  readonly scenario: Scenario;
  readonly timeline: Timeline;
  readonly state: SimState;
  readonly lang: Lang;
  /** Base URL for share snippets; absent → the current page (`location.href`). */
  readonly shareBase?: string;
  /** Opens the map zoomed into `block` of `lane`. */
  zoomTo(lane: LaneId, block: BlockId | null): void;
}

const KEY = 'jv';

export const setJv = (ctx: JvContext): JvContext => setContext(KEY, ctx);
export const getJv = (): JvContext => getContext<JvContext>(KEY);
