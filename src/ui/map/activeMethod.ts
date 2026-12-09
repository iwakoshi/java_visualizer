import type { HotMethod, LaneId, MethodBytecode, Scenario, SimState, SourceFile, TimelineEvent } from '../../engine/types';

/** Shown while no event names a hot method (build phase, startup, anonymous JIT work). */
export const DEFAULT_HOT_METHOD = 'PriceCalculator.total';

/** Story ms the execution cursor stays on each source line. */
export const CURSOR_STEP_MS = 400;

export interface ActiveMethod {
  hot: HotMethod;
  bytecode: MethodBytecode | null;
  source: SourceFile | null;
  /** Source line of the method's first bytecode instruction, or null without bytecode. */
  line: number | null;
  /** Source lines the method's bytecode maps to, in the order they first appear. */
  lines: number[];
}

/**
 * Id of the method the Source and javac miniatures follow: the latest event's method if it is a hot one.
 * A primitive, so `$derived` consumers of `activeMethod` recompute only when it changes.
 */
export function activeMethodId(s: Scenario, lastEvents: TimelineEvent[]): string {
  const latest = lastEvents.at(-1)?.data.method;
  return s.hotMethods.some((h) => h.id === latest) ? String(latest) : DEFAULT_HOT_METHOD;
}

/** Bytecode, source file and active line of the hot method `id`. */
export function activeMethod(s: Scenario, id: string): ActiveMethod | null {
  const hot = s.hotMethods.find((h) => h.id === id);
  if (!hot) return null;
  const bytecode = s.bytecode.find((b) => b.className === hot.className && b.method === hot.method) ?? null;
  const source = s.sources.find((f) => f.path.endsWith(`/${hot.className}.java`) || f.path === `${hot.className}.java`) ?? null;
  const lines = [...new Set(bytecode?.instructions.map((x) => x.line) ?? [])];
  return { hot, bytecode, source, line: lines[0] ?? null, lines };
}

/** The app's code only runs once the lane serves requests: never during the build or the startup. */
export function isExecuting(state: SimState, lane: LaneId): boolean {
  return state.phase === 'run' && state.lanes[lane].ready;
}

/**
 * Highlighted source line. While `executing`, it is the execution cursor: it steps through the method's
 * lines every CURSOR_STEP_MS of story time so the code visibly "runs" (without motion it stays on the
 * first line). Otherwise it is a static line ↔ bytecode correspondence on the method's first line.
 */
export function cursorLine(am: ActiveMethod | null, storyMs: number, motion: boolean, executing: boolean): number | null {
  if (!am || am.lines.length === 0) return null;
  if (!motion || !executing) return am.lines[0];
  return am.lines[Math.floor(storyMs / CURSOR_STEP_MS) % am.lines.length];
}
