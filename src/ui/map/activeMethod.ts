import type { HotMethod, MethodBytecode, Scenario, SourceFile, TimelineEvent } from '../../engine/types';

/** Shown while no event names a hot method (build phase, startup, anonymous JIT work). */
export const DEFAULT_HOT_METHOD = 'PriceCalculator.total';

export interface ActiveMethod {
  hot: HotMethod;
  bytecode: MethodBytecode | null;
  source: SourceFile | null;
  /** Source line of the method's first bytecode instruction, or null without bytecode. */
  line: number | null;
}

/** The method the Source and javac miniatures follow: the latest event's method if it is a hot one. */
export function activeMethod(s: Scenario, lastEvents: TimelineEvent[]): ActiveMethod | null {
  const latest = lastEvents.at(-1)?.data.method;
  const hot = s.hotMethods.find((h) => h.id === latest) ?? s.hotMethods.find((h) => h.id === DEFAULT_HOT_METHOD);
  if (!hot) return null;
  const bytecode = s.bytecode.find((b) => b.className === hot.className && b.method === hot.method) ?? null;
  const source = s.sources.find((f) => f.path.endsWith(`/${hot.className}.java`) || f.path === `${hot.className}.java`) ?? null;
  return { hot, bytecode, source, line: bytecode?.instructions[0]?.line ?? null };
}
