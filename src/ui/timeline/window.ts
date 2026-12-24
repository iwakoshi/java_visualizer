import { RUN_END_MS } from '../../engine/constants';
import type { JfrEvent } from '../../engine/jfr';

/** The timeline's window as rules without a screen: its page, its marks and which one a click means. Pure. */

export interface Page { from: number; to: number }              // run ms

/** Run ms lost in a trip to story time and back: 50 s comes back as 49,999.99999999999 ms. */
export const TIME_EPS_MS = 1e-6;

/** The page of `winMs` that holds run ms t; at runEndMs, the last page. */
export function pageAt(t: number, winMs: number, runEndMs: number): Page {
  const from = Math.max(0, Math.min(Math.floor((t + TIME_EPS_MS) / winMs) * winMs, runEndMs - winMs));
  return { from, to: from + winMs };
}

export interface Mark { events: JfrEvent[]; x0: number; x1: number }   // x in 0..1 of the page

/** Position of an event (from 1) among the ones its mark holds. */
export interface Place { index: number; count: number }

/** When the drawing of an event ends: a safepoint lasts until the app runs again, not just until the threads arrive. */
const drawnEnd = (e: JfrEvent) => e.stopEnd ?? e.end;

/** Where run ms t falls on the page, clipped to 0..1. */
export const pageX = (t: number, page: Page) => Math.min(1, Math.max(0, (t - page.from) / (page.to - page.from)));

/**
 * Marks of one row and track: events touching the page, joined while closer than `minGap` (0..1). `events` is sorted by
 * start. Closeness is from start to start: a mark stays as narrow as what is in it, and back-to-back compilations stay
 * apart. An event belongs to the page its start is in, and to every later one it lasts into. The last page has no upper
 * bound: a pause that begins at the end of the run has its collection a fraction of a ms later, on no other page.
 */
export function marksOf(events: JfrEvent[], page: Page, minGap: number): Mark[] {
  const last = page.to >= RUN_END_MS;
  const marks: Mark[] = [];
  for (const e of events) {
    if (drawnEnd(e) < page.from || (!last && e.start >= page.to)) continue;
    const x0 = pageX(e.start, page);
    const x1 = pageX(drawnEnd(e), page);
    const mark = marks.at(-1);
    if (mark && x0 - mark.x0 < minGap) {
      mark.events.push(e);
      mark.x1 = Math.max(mark.x1, x1);
    } else {
      marks.push({ events: [e], x0, x1 });
    }
  }
  return marks;
}

/** The mark as drawn: at least `minWidth` (0..1) wide, inside the page. */
export function asDrawn<M extends Mark>(m: M, minWidth: number): M {
  const x0 = Math.min(m.x0, 1 - minWidth);
  return { ...m, x0, x1: Math.max(m.x1, x0 + minWidth) };
}

/** The mark nearest to x within `reach` (0..1), or null. `marks` comes in paint order: on a tie, the one on top wins. */
export function nearestMark(marks: Mark[], x: number, reach: number): Mark | null {
  let best: Mark | null = null;
  let bestDistance = reach;
  for (const m of marks) {
    const distance = Math.max(m.x0 - x, x - m.x1, 0);
    if (distance > bestDistance) continue;
    best = m;
    bestDistance = distance;
  }
  return best;
}
