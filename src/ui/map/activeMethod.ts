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
  return { hot, bytecode, source, line: bytecode?.instructions[0]?.line ?? null };
}
