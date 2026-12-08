import type { SimState } from '../../engine/types';

export type ThreadKind = SimState['lanes'][keyof SimState['lanes']]['threads'][number]['kind'];

/** Color per thread kind: app threads blue (mockup), compiler threads in their JIT tier color, GC orange. */
export const THREAD_COLORS: Record<ThreadKind, string> = {
  app: '#60a5fa', 'jit-c1': '#22d3ee', 'jit-c2': '#a78bfa', gc: '#f97316',
};

/** "worker-1" → "w-1", "C2 CompilerThread0" → "C2#0": fits a miniature core square. */
export function shortThread(name: string): string {
  const worker = /^worker-(\d+)$/.exec(name);
  if (worker) return `w-${worker[1]}`;
  const jit = /^(C[12]) CompilerThread(\d+)$/.exec(name);
  if (jit) return `${jit[1]}#${jit[2]}`;
  return name;
}
