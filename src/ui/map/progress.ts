import type { Phase, Segment } from '../../engine/types';

export type StepStatus = 'pending' | 'active' | 'done';

/** Where the story is relative to a timeline segment: not started, running (with its 0..1 progress) or done. */
export function stepStatus(seg: Pick<Segment, 'phase' | 'start' | 'end'>, phase: Phase, simMs: number): { status: StepStatus; progress: number } {
  if (seg.phase !== phase) return seg.phase === 'build' ? { status: 'done', progress: 1 } : { status: 'pending', progress: 0 };
  if (simMs < seg.start) return { status: 'pending', progress: 0 };
  if (simMs >= seg.end) return { status: 'done', progress: 1 };
  return { status: 'active', progress: (simMs - seg.start) / (seg.end - seg.start) };
}
