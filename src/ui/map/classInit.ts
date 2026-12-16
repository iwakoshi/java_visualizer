import type { LaneTimeline } from '../../engine/types';

/**
 * Run-ms window in which each loaded class initializes, in load order. Initialization waits for the first active use
 * (JVMS §5.5): JDK classes are used as soon as they load; app classes when DI instantiates the beans.
 */
export function initWindows(lane: LaneTimeline): { start: number; end: number }[] {
  const loads = lane.events.filter((e) => e.kind === 'cl.load');
  const di = lane.segments.find((s) => s.phase === 'run' && s.kind === 'di.wire');
  const appCount = loads.filter((e) => e.data.loader === 'app').length;
  let app = 0;
  return loads.map((e, i) => {
    if (e.data.loader === 'app' && di) {
      const slot = (di.end - di.start) / appCount;
      const start = di.start + app++ * slot;
      return { start, end: start + slot };
    }
    const next = loads[i + 1]?.t ?? lane.readyMs;
    return { start: e.t + (next - e.t) * 0.75, end: next };
  });
}
