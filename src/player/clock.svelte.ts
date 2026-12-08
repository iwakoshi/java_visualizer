export interface Clock {
  readonly storyMs: number;
  readonly playing: boolean;
  readonly speed: number;
  play(): void;
  pause(): void;
  reset(): void;
  /** Advances to the next event time of any track (or +500 story ms); pauses. */
  step(): void;
  seek(storyMs: number): void;
  setSpeed(x: 0.25 | 0.5 | 1 | 2 | 4): void;
  /** Called by rAF; exposed for tests. */
  tick(realDeltaMs: number): void;
  destroy(): void;
}

const STEP_FALLBACK_MS = 500;

export function createClock(opts: {
  totalMs: number;
  eventStoryTimes: () => number[];
  initialMs?: number;
  autoplay?: boolean;
}): Clock {
  const total = opts.totalMs;
  const clamp = (ms: number) => Math.min(total, Math.max(0, ms));

  let storyMs = $state(clamp(opts.initialMs ?? 0));
  let playing = $state(false);
  let speed = $state(1);
  let rafId: number | null = null;
  let lastTs: number | null = null;

  function cancelLoop() {
    if (rafId !== null && typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(rafId);
    rafId = null;
    lastTs = null;
  }

  function loop(ts: number) {
    if (!playing) return;
    if (lastTs !== null) tick(ts - lastTs);
    lastTs = ts;
    rafId = playing ? requestAnimationFrame(loop) : null;
  }

  function tick(realDeltaMs: number) {
    if (!playing) return;
    storyMs = clamp(storyMs + realDeltaMs * speed);
    if (storyMs >= total) pause();
  }

  function play() {
    if (playing) return;
    if (storyMs >= total) storyMs = 0;
    playing = true;
    if (typeof requestAnimationFrame !== 'undefined') {
      lastTs = null;
      rafId = requestAnimationFrame(loop);
    }
  }

  function pause() {
    playing = false;
    cancelLoop();
  }

  const clock: Clock = {
    get storyMs() { return storyMs; },
    get playing() { return playing; },
    get speed() { return speed; },
    play,
    pause,
    reset() {
      pause();
      storyMs = 0;
    },
    step() {
      pause();
      const next = opts
        .eventStoryTimes()
        .slice()
        .sort((a, b) => a - b)
        .find((t) => t > storyMs);
      storyMs = clamp(next ?? storyMs + STEP_FALLBACK_MS);
    },
    seek(ms) { storyMs = clamp(ms); },
    setSpeed(x) { speed = x; },
    tick,
    destroy: pause,
  };

  if (opts.autoplay) play();
  return clock;
}
