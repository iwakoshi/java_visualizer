/** Runs `step` in a later browser task. */
export type Defer = (step: () => void) => void;

/**
 * A new task as soon as the browser is free, so it can paint and answer clicks in between. A message rather than a
 * timer: browsers slow the timers of offscreen iframes down.
 */
export const nextTask: Defer = (step) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => {
    port1.close();
    step();
  };
  port2.postMessage(null);
};

/** Runs the steps in order, each in its own task. Returns a cancel function. */
export function runInTurns(steps: (() => void)[], defer: Defer): () => void {
  let next = 0;
  let cancelled = false;
  const turn = () => {
    if (cancelled) return;
    steps[next++]();
    if (next < steps.length) defer(turn);
  };
  if (steps.length) defer(turn);
  return () => { cancelled = true; };
}
