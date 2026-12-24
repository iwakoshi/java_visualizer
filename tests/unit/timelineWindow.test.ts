import { describe, expect, it } from 'vitest';
import { jfrEvents, type JfrEvent } from '../../src/engine/jfr';
import type { LaneId, Timeline } from '../../src/engine/types';
import { asDrawn, marksOf, nearestMark, pageAt, type Mark } from '../../src/ui/timeline/window';
import { sim } from './helpers/pauses';

const lane = (tl: Timeline, id: LaneId) => tl.lanes.find((l) => l.lane === id)!;
const ev = (id: number, start: number, end = start, more: Partial<JfrEvent> = {}): JfrEvent =>
  ({ id, row: 'gc', name: 'jdk.GCPhasePause', start, end, track: 0, ...more });
const ids = (marks: Mark[]) => marks.map((m) => m.events.map((e) => e.id));
const PAGE = { from: 10_000, to: 20_000 };

describe('pageAt', () => {
  it('pages hold the instant, and the end shows the last page (rule 9)', () => {
    expect(pageAt(0, 10_000, 120_000)).toEqual({ from: 0, to: 10_000 });
    expect(pageAt(9_999.9, 10_000, 120_000)).toEqual({ from: 0, to: 10_000 });
    expect(pageAt(40_000, 10_000, 120_000)).toEqual({ from: 40_000, to: 50_000 });
    expect(pageAt(120_000, 10_000, 120_000)).toEqual({ from: 110_000, to: 120_000 });
  });

  it('an instant a float error short of a page is on that page', () => {
    expect(pageAt(50_000 - 1e-8, 10_000, 120_000)).toEqual({ from: 50_000, to: 60_000 });
  });

  it('the last page is full even when the pages do not divide the run', () => {
    expect(pageAt(119_000, 50_000, 120_000)).toEqual({ from: 70_000, to: 120_000 });
  });
});

describe('marksOf', () => {
  it('grouping loses nothing (rule 10) and bounds the marks', () => {
    const events = jfrEvents(lane(sim({ cores: 32, load: 100000 }), 'traditional')).filter((e) => e.row === 'gc');
    const page = pageAt(60_000, 30_000, 120_000);
    const touching = events.filter((e) => e.start < page.to && e.end >= page.from).length;
    const marks = marksOf(events, page, 0.004);
    expect(touching).toBeGreaterThan(251);
    expect(marks.reduce((n, m) => n + m.events.length, 0)).toBe(touching);
    expect(marks.length).toBeLessThanOrEqual(251);
    expect(marks.length).toBeGreaterThan(1);
  });

  it('keeps the events that touch the page, clipped to it', () => {
    const marks = marksOf([ev(0, 0, 9_999), ev(1, 9_000, 11_000), ev(2, 15_000), ev(3, 19_000, 25_000), ev(4, 20_000)], PAGE, 0.004);
    expect(ids(marks)).toEqual([[1], [2], [3]]);
    expect(marks.map((m) => [m.x0, m.x1])).toEqual([[0, 0.1], [0.5, 0.5], [0.9, 1]]);
  });

  it('the last page also holds what starts at the end of the run, or just past it', () => {
    const last = pageAt(120_000, 10_000, 120_000);
    const marks = marksOf([ev(0, 115_000), ev(1, 120_000), ev(2, 120_000.2, 120_009)], last, 0.004);
    expect(ids(marks)).toEqual([[0], [1, 2]]);
    expect(marks[1]).toMatchObject({ x0: 1, x1: 1 });
  });

  it('every event of a run is in some page', () => {
    // these runs have pauses whose collection starts after the last instant
    for (const l of sim({ cores: 32, load: 100000 }).lanes) {
      const seen = new Set<number>();
      for (let from = 0; from < 120_000; from += 10_000) {
        for (const m of marksOf(jfrEvents(l), pageAt(from, 10_000, 120_000), 0.004)) for (const e of m.events) seen.add(e.id);
      }
      expect(seen.size, l.lane).toBe(jfrEvents(l).length);
    }
  });

  it('joins events that start in the same place, and keeps back-to-back ones apart', () => {
    const marks = marksOf([ev(0, 11_000, 12_000), ev(1, 11_020, 11_500), ev(2, 12_000, 13_000), ev(3, 14_000)], PAGE, 0.004);
    expect(ids(marks)).toEqual([[0, 1], [2], [3]]);
    expect(marks[0].x1).toBeCloseTo(0.2, 9);
  });

  it('a stop lasts until the app runs again, so one that crosses the page turn is on both pages', () => {
    const stop = ev(0, 9_990, 9_995, { row: 'stopped', name: 'jdk.SafepointBegin', stopEnd: 11_000 });
    expect(marksOf([stop], { from: 0, to: 10_000 }, 0.004)).toMatchObject([{ x1: 1 }]);
    expect(marksOf([stop], PAGE, 0.004)).toMatchObject([{ x0: 0, x1: 0.1 }]);
  });
});

describe('nearestMark', () => {
  const mark = (id: number, x0: number, x1 = x0): Mark => ({ events: [ev(id, 0)], x0, x1 });

  it('picks the closest within reach', () => {
    const marks = [mark(0, 0.1, 0.2), mark(1, 0.25), mark(2, 0.9)];
    expect(nearestMark(marks, 0.15, 0.02)).toBe(marks[0]);
    expect(nearestMark(marks, 0.22, 0.04)).toBe(marks[0]);
    expect(nearestMark(marks, 0.24, 0.04)).toBe(marks[1]);
    expect(nearestMark(marks, 0.89, 0.02)).toBe(marks[2]);
    expect(nearestMark(marks, 0.5, 0.02)).toBeNull();
    expect(nearestMark([], 0.5, 1)).toBeNull();
  });

  it('a short mark over a long one wins, or it could never be picked', () => {
    const marks = [mark(0, 0.1, 0.5), mark(1, 0.3, 0.31)];
    expect(nearestMark(marks, 0.305, 0.01)).toBe(marks[1]);
    expect(nearestMark(marks, 0.4, 0.01)).toBe(marks[0]);
  });

  it('on a tie the mark drawn on top wins: marks come in paint order', () => {
    const marks = [mark(0, 0.3, 0.31), mark(1, 0.1, 0.5)];
    expect(nearestMark(marks, 0.305, 0.01)).toBe(marks[1]);
  });

  it('asDrawn gives a mark its smallest width, inside the page', () => {
    expect(asDrawn(mark(0, 0.5), 0.01)).toMatchObject({ x0: 0.5, x1: 0.51 });
    expect(asDrawn(mark(0, 0.2, 0.4), 0.01)).toMatchObject({ x0: 0.2, x1: 0.4 });
    expect(asDrawn(mark(0, 1), 0.01)).toMatchObject({ x0: 0.99, x1: 1 });
  });
});
