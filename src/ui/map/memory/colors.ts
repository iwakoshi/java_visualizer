import { THREAD_COLORS } from '../threads';
import type { ThreadStack } from '../stacks';

/** Stack column color: the thread kind's color; main gets the app blue. */
export const stackColor = (kind: ThreadStack['kind']): string => (kind === 'main' ? THREAD_COLORS.app : THREAD_COLORS[kind]);
