import { memoryAt } from './memory';
import { activeProcessorCount, ciCompilerCount } from '../flags/rules';
import { STORY_TOTAL_MS, toSim } from './timescale';
import type { LaneId, LaneTimeline, Phase, Scenario, SimState, TimelineEvent, Timeline } from './types';

type LaneState = SimState['lanes'][LaneId];
type Thread = LaneState['threads'][number];

/** Number of leading items for which `before` holds (the list is partitioned by it). */
function countWhile<T>(xs: T[], before: (x: T) => boolean): number {
  let lo = 0;
  let hi = xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (before(xs[mid])) lo = mid + 1; else hi = mid;
  }
  return lo;
}

function activeSegment(lane: LaneTimeline, phase: Phase, simMs: number) {
  const segs = lane.segments.filter((x) => x.phase === phase && x.start <= simMs);
  // the latest-starting segment still open at simMs; the final one also owns its end instant
  for (let i = segs.length - 1; i >= 0; i--) {
    if (simMs < segs[i].end || (phase === 'run' && simMs === segs[i].end && segs[i].label !== undefined)) return segs[i];
  }
  return null;
}

function threadsFor(lane: LaneId, tl: Timeline, busy: number): Thread[] {
  const apc = activeProcessorCount(tl.params);
  const workers = Math.min(apc * 2, 8);
  const jit: Thread[] = [];
  if (lane !== 'native') {
    const { c1, c2 } = ciCompilerCount(apc, tl.params);
    for (let i = 0; i < c1; i++) jit.push({ name: `C1 CompilerThread${i}`, kind: 'jit-c1', core: null });
    for (let i = 0; i < c2; i++) jit.push({ name: `C2 CompilerThread${i}`, kind: 'jit-c2', core: null });
  }
  let core = 0;
  // samples only carry a count of busy compiler threads: take the first N of [C1..., C2...]
  jit.slice(0, busy).forEach((t) => { if (core < apc) t.core = core++; });
  const app: Thread[] = Array.from({ length: workers }, (_, i) => {
    const t: Thread = { name: `worker-${i + 1}`, kind: 'app', core: null };
    if (core < apc) t.core = core++;
    return t;
  });
  return [...app, ...jit];
}

export function stateAt(tl: Timeline, s: Scenario, storyMs: number): SimState {
  const ms = Math.min(STORY_TOTAL_MS, Math.max(0, storyMs));
  const { phase, simMs } = toSim(ms, tl);
  const rank = (e: TimelineEvent) => (e.phase === 'build' ? 0 : 1);
  const now = phase === 'build' ? 0 : 1;

  const lanes = {} as SimState['lanes'];
  for (const lane of tl.lanes) {
    const sampleMs = phase === 'build' ? 0 : simMs;   // samples are on the run clock
    const si = Math.max(0, countWhile(lane.samples, (x) => x.t <= sampleMs) - 1);
    const sample = lane.samples[si];
    const reached = countWhile(lane.events, (e) => rank(e) < now || (rank(e) === now && e.t <= simMs));
    const running = phase === 'run';
    lanes[lane.lane] = {
      activeSegment: activeSegment(lane, phase, simMs),
      loadedClasses: lane.events.slice(0, reached)
        .filter((e) => e.kind === 'cl.load').map((e) => String(e.data.class)),
      methods: sample.methods.map((m) => ({ ...m })),
      rps: running ? sample.rps : 0,
      ready: running && simMs >= lane.readyMs,
      threads: running ? threadsFor(lane.lane, tl, sample.compilingThreads) : [],
      lastEvents: lane.events.slice(Math.max(0, reached - 5), reached),
      memory: running ? memoryAt(lane, s, tl.params, simMs) : null,
    };
  }
  return { storyMs: ms, phase, simMs, lanes };
}
