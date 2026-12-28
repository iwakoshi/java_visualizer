import type { MethodState } from './types';

/**
 * What the methods of a lane were at every step, without a list of objects per step: a run has thousands of steps and
 * the page reads the methods of a few. `record` notes the methods as they are now and returns how to read that step:
 * its list is built on the first read and kept. At most `steps` records.
 */
export function createMethodLog(methods: readonly MethodState[], steps: number): { record(): () => MethodState[] } {
  const n = methods.length;
  const invocations = new Float64Array(n * steps);
  /** All but the counters; replaced, never changed, when a method differs: the steps in between share it. */
  let facts: Omit<MethodState, 'invocations'>[] = [];
  let used = 0;
  const copy = () => methods.map(({ id, tier, compiling, profiled }) => ({ id, tier, compiling, profiled }));
  return {
    record() {
      const from = used;
      used += n;
      let same = facts.length === n;
      for (let i = 0; i < n; i++) {
        const m = methods[i];
        invocations[from + i] = m.invocations;
        const f = facts[i];
        same = same && f.tier === m.tier && f.compiling === m.compiling && f.profiled === m.profiled;
      }
      if (!same) facts = copy();
      const now = facts;
      let list: MethodState[] | null = null;
      return () => (list ??= now.map(({ id, tier, compiling, profiled }, i) => (
        { id, tier, invocations: invocations[from + i], compiling, profiled })));
    },
  };
}
