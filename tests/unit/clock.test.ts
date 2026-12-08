import { describe, expect, it } from 'vitest';
import { createClock } from '../../src/player/clock.svelte';

const mk = (over: Partial<Parameters<typeof createClock>[0]> = {}) =>
  createClock({ totalMs: 10000, eventStoryTimes: () => [3000, 1000, 6000], ...over });

describe('createClock', () => {
  it('starts paused at 0 with speed 1', () => {
    const c = mk();
    expect([c.storyMs, c.playing, c.speed]).toEqual([0, false, 1]);
  });

  it('tick does nothing while paused', () => {
    const c = mk();
    c.tick(1000);
    expect(c.storyMs).toBe(0);
  });

  it('tick(1000) at speed 2 advances 2000', () => {
    const c = mk();
    c.setSpeed(2);
    c.play();
    c.tick(1000);
    expect(c.storyMs).toBe(2000);
    c.destroy();
  });

  it('seek clamps to [0, total]', () => {
    const c = mk();
    c.seek(-10);
    expect(c.storyMs).toBe(0);
    c.seek(1e9);
    expect(c.storyMs).toBe(10000);
  });

  it('step at the end does not change storyMs', () => {
    const c = mk();
    c.seek(10000);
    c.step();
    expect(c.storyMs).toBe(10000);
    expect(c.playing).toBe(false);
  });

  it('step goes to the next strictly greater event time and pauses', () => {
    const c = mk();
    c.play();
    c.step();
    expect(c.storyMs).toBe(1000);
    expect(c.playing).toBe(false);
    c.step();
    expect(c.storyMs).toBe(3000);
    c.step();
    expect(c.storyMs).toBe(6000);
  });

  it('step without later events advances 500 clamped to total', () => {
    const c = mk();
    c.seek(6000);
    c.step();
    expect(c.storyMs).toBe(6500);
    c.seek(9800);
    c.step();
    expect(c.storyMs).toBe(10000);
  });

  it('setSpeed during play changes the next tick', () => {
    const c = mk();
    c.play();
    c.tick(1000);
    expect(c.storyMs).toBe(1000);
    c.setSpeed(4);
    c.tick(1000);
    expect(c.storyMs).toBe(5000);
    c.destroy();
  });

  it('pauses on reaching total', () => {
    const c = mk();
    c.play();
    c.tick(99999);
    expect(c.storyMs).toBe(10000);
    expect(c.playing).toBe(false);
  });

  it('play at the end restarts from 0', () => {
    const c = mk();
    c.seek(10000);
    c.play();
    expect(c.storyMs).toBe(0);
    expect(c.playing).toBe(true);
    c.destroy();
  });

  it('reset pauses and returns to 0', () => {
    const c = mk();
    c.play();
    c.tick(500);
    c.reset();
    expect([c.storyMs, c.playing]).toEqual([0, false]);
  });

  it('honors initialMs and autoplay', () => {
    const c = mk({ initialMs: 2500, autoplay: true });
    expect(c.storyMs).toBe(2500);
    expect(c.playing).toBe(true);
    c.destroy();
  });

  it('two clocks are independent', () => {
    const a = mk();
    const b = mk();
    a.play();
    a.tick(1000);
    b.tick(1000);
    expect(a.storyMs).toBe(1000);
    expect(b.storyMs).toBe(0);
    expect(b.playing).toBe(false);
    a.setSpeed(4);
    expect(b.speed).toBe(1);
    a.destroy();
  });
});
