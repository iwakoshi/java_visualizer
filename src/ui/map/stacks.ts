import { STACK_RESERVED_MB } from '../../engine/constants';
import type { LaneId, Scenario, SimState, Timeline } from '../../engine/types';
import { activeMethodId } from './activeMethod';
import { busyCompilerThreads, type ThreadKind } from './threads';

export type Frame = { label: string; kind: 'app' | 'jvm' | 'compile' };
/** One thread's stack; `frames` go from the bottom (outermost) to the top. */
export interface ThreadStack { thread: string; kind: 'main' | ThreadKind; frames: Frame[]; reservedMb: number }

/**
 * Thread stacks of a lane for the memory map. Before the lane is ready only `main` exists, running the current
 * startup step. Afterwards every thread of the state gets a stack: workers all show the request frames ending in
 * the active method (a declared simplification), busy compiler threads the method they compile, idle ones (and idle carriers) nothing.
 */
export function threadStacks(state: SimState, lane: LaneId, s: Scenario, tl: Timeline): ThreadStack[] {
  const st = state.lanes[lane];
  if (!st.ready) {
    const step = st.activeSegment?.kind;
    return [{ thread: 'main', kind: 'main', frames: step ? [{ label: step, kind: 'jvm' }] : [], reservedMb: STACK_RESERVED_MB }];
  }
  const id = activeMethodId(s, st.lastEvents);
  const hot = s.hotMethods.find((h) => h.id === id);
  const request: Frame[] = [...(hot?.stack ?? []), id].map((label) => ({ label, kind: 'app' }));
  const compiling = [...st.lastEvents].reverse().find((e) => e.kind === 'jit.enqueue')?.data.method;
  let busy = busyCompilerThreads(tl.lanes.find((l) => l.lane === lane), state.phase, state.simMs);
  return st.threads.map((th): ThreadStack => {
    let frames: Frame[] = [];
    if (th.kind === 'app') frames = th.idle ? [] : request;
    else if ((th.kind === 'jit-c1' || th.kind === 'jit-c2') && busy > 0) {
      busy--;
      frames = [{ label: compiling === undefined ? '…' : String(compiling), kind: 'compile' }];
    }
    return { thread: th.name, kind: th.kind, frames, reservedMb: STACK_RESERVED_MB };
  });
}
