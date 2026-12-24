# JFR-style Timeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A third mode, "Linha do tempo", that puts one lane's safepoints, GC, compilations, deopts and class loads on one axis, names each event as JFR does, and shows what a `default` or `profile` recording would miss.

**Architecture:**
- `runJit` already knows when each compilation starts; it now returns that in a new lane field, `compilations`. Nothing else in the engine output changes.
- `src/engine/jfr.ts` turns a `LaneTimeline` into a sorted list of JFR events, and holds the recording limits. It is pure.
- `src/ui/timeline/window.ts` holds the pure view rules (page, grouping, nearest mark). The Svelte components only render.
- The clock stays the single source of time. The view adds only a local selection.

**Tech Stack:** Svelte 5 runes, TypeScript 5, vitest + @testing-library/svelte (jsdom), Playwright (Chromium).

**Spec:** `docs/superpowers/specs/2026-12-24-jfr-timeline-design.md`. The §6 rules become tests; the §7 decisions are binding.

## Global Constraints

- URL: `mode=timeline`; `win=2|10|30` (seconds, default 10); `rec=all|default|profile` (default `all`). Invalid values fall back to the default. Published links keep their meaning; the default mode stays `compare`.
- `events`, `samples`, `segments` and `throughput` stay identical. The hashes in `threadsCompat.test.ts` and `jitCompat.test.ts` never change.
- JFR names, verbatim and never translated: `jdk.SafepointBegin`, `jdk.GCPhasePause`, `jdk.GCPhaseConcurrent`, `jdk.ZAllocationStall`, `jdk.Compilation`, `jdk.Deoptimization`, `jdk.ClassLoad`, `jdk.CompilerInlining`.
- Limits (JDK 25): `jdk.Compilation` 1000 ms in `default`, 100 ms in `profile`; `jdk.SafepointBegin` 10 ms in `default`, 0 in `profile`; `jdk.ClassLoad` off in both; every other row event recorded in both.
- An event outside the recording becomes an outline and never disappears. Its detail says why.
- Nothing suggests a real recording: the "valores ilustrativos" notice stays visible.
- Color is never the only cue: recorded or not, arrival, stopped and stalled also differ in shape, pattern or text.
- Every user-facing string exists in PT and EN in `src/i18n/strings.ts`. Numbers follow the language.
- Respect `prefers-reduced-motion`. The layout holds at 360 px without widening the page.
- Determinism: no `Math.random` and no wall clock in the engine or the view rules.
- Run the suite with `npx vitest run --maxWorkers=3`.
- Never push. Commit only on `feat/jfr-timeline`.

## Review Focus

1. **A clicked event and the shared link:** the link keeps whole story ms (about 5 run ms), so rounding down would show the previous event. Expect the same event after opening the link. Test in Task 4.
2. **`cores=32&load=100000`, about 1,850 collections, and `win=30`:** expect grouped marks and a bounded DOM. Tests in Tasks 3 and 5.
3. **`t` at the very end (120 s) and during the build:** expect the last full page, and the first page with the "recording starts" text. Tests in Task 3.
4. **Changing the lane or a setting with an event selected:** the selected event may no longer exist. Expect the latest event of the new run, never stale data or a crash. Test in Task 4.
5. **Native lane, and `stopAt=1`:** no compilations on native, no C2 ever. Expect only the two rows with their reason on native, and an empty C2 row that says C2 does not run. Test in Task 3.

---

### Task 1: Compilations and the JFR event list

**Files:**
- Create: `src/engine/jfr.ts`, `tests/unit/jfr.test.ts`
- Modify: `src/engine/types.ts`, `src/engine/jit.ts`, `src/engine/simulate.ts`

**Interfaces:**
- Produces, in `types.ts`:

```ts
/** One finished JIT compilation, in run ms. `thread`: index among the threads of its compiler. */
export interface Compilation {
  method: string; tier: 1 | 2 | 3 | 4; compiler: 'c1' | 'c2'; thread: number;
  enqueuedAt: number; start: number; end: number;
}
// LaneTimeline gains: compilations: Compilation[]   (sorted by end; [] on native)
```

- Produces, in `jfr.ts`:

```ts
export type JfrRow = 'stopped' | 'gc' | 'concurrent' | 'c1' | 'c2' | 'deopt' | 'classes';
export type JfrName = 'jdk.SafepointBegin' | 'jdk.GCPhasePause' | 'jdk.GCPhaseConcurrent' | 'jdk.ZAllocationStall'
  | 'jdk.Compilation' | 'jdk.Deoptimization' | 'jdk.ClassLoad';
export type Recording = 'all' | 'default' | 'profile';
export interface JfrEvent {
  id: number;                    // index in the lane's list
  row: JfrRow; name: JfrName;
  start: number; end: number;    // run ms; end === start for an instant event
  track: number;                 // compiler thread; 1 for ZGC old cycles; else 0
  stopEnd?: number;              // SafepointBegin only: when the app runs again
  source?: TimelineEvent;        // the engine event behind it (none for a compilation)
  compilation?: Compilation;     // jdk.Compilation only
  inlined?: string[];            // jdk.Compilation only: methods of the jit.inline events at its end
}
/** Rows a lane can show, in screen order: only 'stopped' and 'gc' on native. */
export function jfrRows(lane: LaneId): JfrRow[];
/** The lane's run as JFR events, sorted by start (ties: engine order). Cached per lane object. */
export function jfrEvents(lane: LaneTimeline): JfrEvent[];
export type NotRecorded = { why: 'off' } | { why: 'short'; limitMs: number };
/** null when `rec` would record the event. */
export function notRecorded(e: JfrEvent, rec: Recording): NotRecorded | null;
export function countRecorded(events: JfrEvent[], rec: Recording): { recorded: number; left: number };
```

- Mapping:
  - An engine event with `data.pause === true` gives a `SafepointBegin` `[t, t + safepointMs]` with `stopEnd = t + durationMs`, then a `GCPhasePause` `[t + safepointMs, t + durationMs]`.
  - `gc.concurrent` also gives a `GCPhaseConcurrent`: G1 `[t, t + durationMs]`; ZGC `[concurrentFrom, concurrentFrom + concurrentMs]`.
  - `gc.stall` gives a `ZAllocationStall` in row `stopped`.
  - `jit.deopt` and `cl.load` are instant. Startup phases, `ready`, `jit.enqueue`, `aot.rejected` and build events give nothing.

- [ ] **Step 1: Write the failing tests** (`sim` from `helpers/pauses.ts`; `lane(tl, id)` finds a lane)

```ts
it('has one compilation per jit.compiled, ending with it (rule 2)', () => {
  for (const over of [{}, { cores: 1 }, { load: 100000, cores: 32 }, { tieredStopAtLevel: 1 }] as Partial<Params>[]) {
    for (const l of sim(over).lanes) {
      const done = l.events.filter((e) => e.kind === 'jit.compiled').map((e) => [e.data.method, e.data.tier, e.t].join());
      expect(l.compilations.map((c) => [c.method, c.tier, c.end].join()).sort()).toEqual(done.sort());
      for (const c of l.compilations) {
        expect(c.enqueuedAt).toBeLessThanOrEqual(c.start);
        expect(c.start).toBeLessThan(c.end);
      }
    }
  }
});
it('durations are the model\'s, without the queue', () => {
  const of = (over: Partial<Params>, c: 'c1' | 'c2') => lane(sim(over), 'traditional').compilations.filter((x) => x.compiler === c).map((x) => x.end - x.start);
  for (const d of of({}, 'c1')) expect(d).toBeCloseTo(50, 6);
  for (const d of of({}, 'c2')) expect(d).toBeCloseTo(400, 6);
  for (const d of of({ cores: 1 }, 'c2')) expect(d).toBeCloseTo(1200, 6);
});
it('a compiler thread never overlaps itself, and nothing ends after the run (rules 3 and 4)', …)
it('a pause is arrival plus GC (rule 5)', () => {
  const l = lane(sim({}), 'traditional');
  const src = l.events.filter((e) => e.data.pause === true);
  const sp = jfrEvents(l).filter((e) => e.name === 'jdk.SafepointBegin');
  const gc = jfrEvents(l).filter((e) => e.name === 'jdk.GCPhasePause');
  expect(sp).toHaveLength(src.length);
  src.forEach((e, i) => {
    expect(sp[i].end).toBeCloseTo(gc[i].start, 9);
    expect(gc[i].end - sp[i].start).toBeCloseTo(Number(e.data.durationMs), 9);
    expect(sp[i].stopEnd).toBeCloseTo(gc[i].end, 9);
  });
});
it('counts what each recording keeps (rules 6 to 8)', () => {
  const ev = jfrEvents(lane(sim({}), 'traditional'));
  const c2 = ev.filter((e) => e.row === 'c2').length;
  expect(countRecorded(ev, 'all')).toEqual({ recorded: 174, left: 0 });
  expect(countRecorded(ev, 'default')).toEqual({ recorded: 18, left: 156 });
  expect(countRecorded(ev, 'profile')).toEqual({ recorded: 35 + c2, left: 174 - 35 - c2 });
});
it('with 1 CPU, default keeps C2 compilations and profile keeps both', () => {
  const ev = jfrEvents(lane(sim({ cores: 1 }), 'traditional'));
  const kept = (rec: Recording) => new Set(ev.filter((e) => e.name === 'jdk.Compilation' && !notRecorded(e, rec)).map((e) => e.row));
  expect([...kept('default')]).toEqual(['c2']);
  expect([...kept('profile')].sort()).toEqual(['c1', 'c2']);
});
it('says why: class loads are off, short compilations are below the limit', …)   // { why: 'off' } and { why: 'short', limitMs: 1000 }
it('a ZGC cycle gives a pause pair and a concurrent phase; a stall has no arrival', …) // timelineWithStall()
it('native has only the stopped and gc rows', …)
```

  Write the four elided tests too, one assertion block each, from the rule in their name.

- [ ] **Step 2: Run them.** `npx vitest run tests/unit/jfr.test.ts`. Expected: FAIL, `jfr.ts` does not exist.

- [ ] **Step 3: Implement.** In `runJit`, a `Job` that a thread takes also keeps its start (`Math.max(at, enqueuedAt)`), and `complete` records the `Compilation`. Keep `finishAt` computed as today, so no float changes. Filter `end <= runEndMs`, like the events. The limits are one table by `JfrName` and `Recording`, commented with the source files of spec §3. Compare durations with a 1e-6 ms tolerance.

- [ ] **Step 4: Verify.** `npx vitest run --maxWorkers=3` and `npm run check`. Expected: all pass, both compat tests included, 0 errors and 0 warnings.

- [ ] **Step 5: Commit.** `feat: compilation spans and the lane's JFR event list`

---

### Task 2: The mode, its URL and its frame

**Files:**
- Create: `src/ui/timeline/TimelineView.svelte`, `tests/unit/timeline.test.ts`
- Modify: `src/embed/params.ts`, `src/ui/Toolbar.svelte`, `src/ui/App.svelte`, `src/ui/Icon.svelte` (icon `timeline`), `src/i18n/strings.ts`
- Test: `tests/unit/params.test.ts`, `tests/unit/shell.test.ts`

**Interfaces:**
- Consumes: `Recording`, `jfrEvents`, `countRecorded` (Task 1)
- Produces:
  - `Mode = 'map' | 'compare' | 'timeline'`; `export type WindowSec = 2 | 10 | 30`; `ViewConfig.win: WindowSec`; `ViewConfig.rec: Recording`
  - `CONFIG_KEYS` gains `'win'` and `'rec'`, after `'zoom'`; `toQuery` writes them there, only when not the default
  - `TimelineView` without props, `data-testid="timeline-view"`: `LaneSelector`, filter (`timeline-rec`, buttons with `aria-pressed`), window size (`timeline-win`, same), count line (`timeline-count`), command (`timeline-command`)

- [ ] **Step 1: Write the failing tests**

```ts
// params.test.ts
it('parses the timeline mode, its window and recording, with fallback', () => {
  const c = (q: string) => parseConfig(new URLSearchParams(q), ['orders']);
  expect(c('')).toMatchObject({ mode: 'compare', win: 10, rec: 'all' });
  expect(c('mode=timeline&win=2&rec=profile')).toMatchObject({ mode: 'timeline', win: 2, rec: 'profile' });
  for (const bad of ['0', '5', 'x', '']) expect(c(`win=${bad}`).win).toBe(10);
  expect(c('rec=nope').rec).toBe('all');
  expect(toQuery(c('mode=timeline&win=30&rec=default'))).toBe('mode=timeline&win=30&rec=default');
  expect(toQuery(c('win=10&rec=all'))).toBe('');
});
// timeline.test.ts
it('counts what the chosen recording keeps', async () => {
  const { getByTestId, getByRole } = mk({ mode: 'timeline', lane: 'traditional' });
  expect(getByTestId('timeline-count').textContent).toContain('174');
  await fireEvent.click(getByRole('button', { name: 'default' }));
  expect(getByTestId('timeline-count').textContent).toMatch(/18 .*156/);
  expect(getByTestId('timeline-command').textContent).toContain('settings=default');
});
```

  Also: `shell.test.ts` asserts the toolbar has three mode buttons, that the third switches `data-mode` to `timeline`, and that the main tab label follows it. `timeline.test.ts` asserts the command of each choice, on JVM and native lanes.

- [ ] **Step 2: Run them.** `npx vitest run tests/unit/params.test.ts tests/unit/shell.test.ts tests/unit/timeline.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.**
  - Replace the two-way mode conditions in `Toolbar` and `App` by a lookup of icon and label per mode.
  - In timeline mode, the toolbar's Step uses only the lane in focus. The build scale stays as in the map.
  - Mode label: PT "Linha do tempo", EN "Timeline". Filter label: "O que o JFR gravaria" / "What JFR would record"; first option "Tudo" / "Everything".
  - Count: PT "{n} eventos na execução" for everything, else "Com {rec}: {n} eventos gravados, {m} de fora". EN "{n} events in the run" / "With {rec}: {n} events recorded, {m} left out".
  - Commands:

```
all:      java "-XX:StartFlightRecording:filename=app.jfr,settings=default,jdk.Compilation#threshold=0ms,jdk.SafepointBegin#threshold=0ms,jdk.ClassLoad#enabled=true,jdk.CompilerInlining#enabled=true" -jar app.jar
default:  java "-XX:StartFlightRecording:filename=app.jfr,settings=default" -jar app.jar
profile:  java "-XX:StartFlightRecording:filename=app.jfr,settings=profile" -jar app.jar
native:   native-image --enable-monitoring=jfr …   then   ./app -XX:StartFlightRecording=filename=app.jfr   (default and profile add ,settings=default.jfc or ,settings=profile.jfc)
```

  - The native note says the executable needs that option at build time and that this was taken from the GraalVM docs; link them.

- [ ] **Step 4: Verify.** The suite and `npm run check`. Expected: all pass.

- [ ] **Step 5: Commit.** `feat: timeline mode with its recording filter and URL`

---

### Task 3: The window with its rows

**Files:**
- Create: `src/ui/timeline/window.ts`, `src/ui/timeline/EventWindow.svelte`, `tests/unit/timelineWindow.test.ts`
- Modify: `src/ui/timeline/TimelineView.svelte`, `src/i18n/strings.ts`
- Test: `tests/unit/timeline.test.ts`

**Interfaces:**
- Consumes: `JfrEvent`, `jfrRows`, `notRecorded` (Task 1); `config.win`, `config.rec` (Task 2)
- Produces, in `window.ts`:

```ts
export interface Page { from: number; to: number }              // run ms
/** The page of `winMs` that holds run ms t; at runEndMs, the last page. */
export function pageAt(t: number, winMs: number, runEndMs: number): Page;
export interface Mark { events: JfrEvent[]; x0: number; x1: number }   // x in 0..1 of the page
/** Marks of one row and track: events touching the page, joined while closer than `minGap` (0..1). */
export function marksOf(events: JfrEvent[], page: Page, minGap: number): Mark[];
/** The mark nearest to x within `reach` (0..1), or null. */
export function nearestMark(marks: Mark[], x: number, reach: number): Mark | null;
```

- `EventWindow` props: `{ events: JfrEvent[]; page: Page; selected: number | null; onSelect: (id: number) => void }`. Rows have `data-testid="timeline-row"` and `data-row`; marks `data-testid="timeline-mark"`, `data-count` and `data-recorded`; the cursor `timeline-cursor`.

- [ ] **Step 1: Write the failing tests**

```ts
it('pages hold the instant, and the end shows the last page (rule 9)', () => {
  expect(pageAt(0, 10_000, 120_000)).toEqual({ from: 0, to: 10_000 });
  expect(pageAt(40_000, 10_000, 120_000)).toEqual({ from: 40_000, to: 50_000 });
  expect(pageAt(120_000, 10_000, 120_000)).toEqual({ from: 110_000, to: 120_000 });
});
it('grouping loses nothing (rule 10) and bounds the marks', () => {
  const ev = jfrEvents(lane(sim({ cores: 32, load: 100000 }), 'traditional')).filter((e) => e.row === 'gc');
  const page = pageAt(60_000, 30_000, 120_000);
  const touching = ev.filter((e) => e.start < page.to && e.end >= page.from).length;
  const marks = marksOf(ev, page, 0.004);
  expect(marks.reduce((n, m) => n + m.events.length, 0)).toBe(touching);
  expect(marks.length).toBeLessThanOrEqual(251);
});
it('nearestMark picks the closest within reach', …)
// timeline.test.ts
it('a compilation left out is an outline, not missing', …)      // rec=default, page of the warm-up: same number of marks as rec=all, data-recorded="false"
it('native shows two rows and says why', …)
it('stopAt=1 keeps the C2 row and says C2 does not run', …)
it('during the build it shows the first page and says when the recording starts', …)
```

  Fill the elided ones from their names; each asserts on rendered marks, rows or text.

- [ ] **Step 2: Run them.** Expected: FAIL, the modules do not exist.

- [ ] **Step 3: Implement.**
  - An event belongs to a page when `start < to && end >= from`; on the last page, `start <= to` counts. Clip `x0` and `x1` to 0..1.
  - Group events that differ in being recorded separately, so an outline never hides a recorded event.
  - A mark is at least 3 px wide. The `stopped` row draws arrival (hatched) and stop (solid) from `start`, `end` and `stopEnd`; a stall has its own pattern and name.
  - C1 and C2 rows: one track per thread, up to 4; with more threads, tracks share by `thread % 4`, and the row label says how many threads there are.
  - The row handles pointer clicks with `nearestMark` (reach 8 px). Marks are not tab stops: keyboard users move with previous and next (Task 4). Each row has an accessible summary: its name and the number of events in the page.
  - Time labels at both ends of the page and at the middle, in seconds.
  - Texts:
    - Rows: PT "App parada", "GC", "GC concorrente", "C1", "C2", "Deopt", "Classes"; EN "App stopped", "GC", "Concurrent GC", "C1", "C2", "Deopt", "Classes".
    - Build: PT "A gravação começa quando a app inicia." EN "The recording starts when the app starts."
    - Native: PT "Sem JIT nem carga de classes em execução: o código já foi compilado (AOT) e as classes já foram carregadas no build." EN "No JIT and no class loading at run time: the code was compiled ahead of time (AOT) and the classes were loaded in the build."

- [ ] **Step 4: Verify.** The suite and `npm run check`. Expected: all pass.

- [ ] **Step 5: Commit.** `feat: timeline window with one row per kind of event`

---

### Task 4: Overview, selection and event detail

**Files:**
- Create: `src/ui/timeline/Overview.svelte`, `src/ui/timeline/EventDetail.svelte`, `src/ui/timeline/selection.ts`
- Modify: `src/ui/timeline/TimelineView.svelte`, `src/i18n/strings.ts`
- Test: `tests/unit/timeline.test.ts`

**Interfaces:**
- Consumes: everything above; `pauseColumns`, `markOpacity` and `LANE_COLORS` from `ThroughputChart.svelte`; `toStory`; `jv.zoomTo`; `scenario.sourceCaptions`
- Produces, in `selection.ts`:

```ts
/** Latest event started by run ms t, or null. */
export function latestAt(events: JfrEvent[], t: number): JfrEvent | null;
/** Whole story ms at which `e` has started: a shared link opened there shows the same event. */
export function seekTarget(e: JfrEvent, tl: Timeline): number;
/** Map block that explains the event. */
export function blockOf(e: JfrEvent): BlockId;
```

  `blockOf`: stopped → `cpu`; gc and concurrent → `memory`; c1, c2 and deopt → `engine`; classes → `classloading`.
- `Overview` (`timeline-overview`, `role="slider"`, value in run seconds); `EventDetail` (`timeline-detail`, props `{ event, recording, onPrev, onNext }`)

- [ ] **Step 1: Write the failing tests**

```ts
it('a clicked event is still the shown one when its link is opened (Review Focus 1)', () => {
  const tl = sim({});
  const ev = jfrEvents(lane(tl, 'traditional'));
  for (const e of ev.filter((x) => x.name !== 'jdk.SafepointBegin')) {
    const t = toSim(seekTarget(e, tl), tl).simMs;
    expect(Number.isInteger(seekTarget(e, tl))).toBe(true);
    expect(t).toBeGreaterThanOrEqual(e.start - 1e-6);
    expect(t - e.start).toBeLessThan(6);
  }
});
it('clicking a mark pauses, seeks and shows the event', …)
it('the deopt detail names the JFR event, the method, the reason and its caption', () => {
  // t=21.6 is run ms ~40,050: the class_check deopt
  const { getByTestId } = mk({ mode: 'timeline', lane: 'traditional', t: 21600 });
  // assert on the text of timeline-detail: 'jdk.Deoptimization', 'PriceCalculator.total', 'class_check', 'DiscountedItem'
});
it('a pause splits into arrival and GC; a compilation splits into queue and compile time', …)
it('says why an event is left out', …)           // default, C2: "não gravado: levou 400 ms, e o limite é 1.000 ms"
it('previous and next walk every event and stop at the ends', …)
it('changing the lane or a setting drops the selection (Review Focus 4)', …)
it('the map button opens the event\'s block at the same instant', …)   // mode map, zoom memory, clock unchanged
it('the overview marks the page and seeks on click and with the arrow keys', …)
```

  If another event sits between the deopt and 21.6 s, pick the `t` with `seekTarget` instead of moving the assertion.

- [ ] **Step 2: Run them.** Expected: FAIL.

- [ ] **Step 3: Implement.**
  - `seekTarget` is `Math.ceil(toStory('run', e.start, tl) - 1e-9)`, clamped to the story.
  - The selection is a local event id. It shows until the clock moves away from its target or the lane's timeline object changes; then `latestAt` takes over. While selected, the page is the one of the event's start, so a mark at the edge of a page does not vanish on click. The clock may then be up to 5 run ms past that page (rounding of the link); clamp the cursor to it. This is the only exception to rule 9.
  - Previous and next start from the shown event and also pause and seek. They walk all events, recorded or not.
  - The overview uses the scale of the Compare chart (startup stretched), the lane's throughput curve, GC columns, deopt diamonds, the startup phases as background, a "ready" line and the page rectangle. It updates only what moves: curve and marks do not recompute per frame.
  - Detail, in the reader's words, with the JFR name in `code`:
    - Stop: PT "Parada de {total} = {a} chegando + {b} de GC"; EN "Stopped for {total} = {a} arriving + {b} of GC". `SafepointBegin` adds: PT "No JFR, este evento mede só a chegada das threads." EN "In JFR, this event measures only the arrival of the threads."
    - Compilation: PT "{q} na fila + {d} compilando"; EN "{q} queued + {d} compiling"; tier; inlined methods, with "o JFR só grava o inlining se você ligar `jdk.CompilerInlining`" / "JFR records inlining only if you enable `jdk.CompilerInlining`".
    - Stall: PT "No JFR há um evento por thread que esperou; aqui é um por parada." EN "In JFR there is one event per waiting thread; here it is one per stop."
    - Not recorded: PT "não gravado: levou {d}, e o limite é {l}" / "não gravado: evento desligado nesta configuração". EN "not recorded: it took {d}, and the limit is {l}" / "not recorded: the event is off in this configuration".
    - Map button: PT "Ver no mapa" / EN "See on the map". For pauses, a line below: PT "O mapa mostra só uma amostra das pausas." EN "The map shows only a sample of the pauses."
  - Before the first event, the detail says there is none yet.

- [ ] **Step 4: Verify.** The suite and `npm run check`. Expected: all pass.

- [ ] **Step 5: Commit.** `feat: timeline overview and event detail`

---

### Task 5: Layout, load, docs and e2e

**Files:**
- Modify: `src/ui/timeline/*.svelte` (styles), `src/i18n/strings.ts` (tour), `README.md`, `tests/e2e/embed.spec.ts`
- Test: `tests/unit/timeline.test.ts`, `tests/e2e/embed.spec.ts`

- [ ] **Step 1: Write the failing tests**
  - e2e, 360 px wide, `embed.html?mode=timeline&lane=traditional&t=21.6&lang=pt`: `settledScrollWidth(page, 'timeline-view')` is at most the viewport, and the detail contains `jdk.Deoptimization`.
  - e2e, same URL with `rec=default`: the count reads 18 and 156; the map button leads to `data-mode="map"` with the engine zoomed.
  - e2e, no console errors for `mode=timeline&lane=native&t=30`, `mode=timeline&cores=32&load=100000&win=30&t=36` and `mode=timeline&gc=zgc&load=100000&ram=1&t=36`.
  - unit: with `cores=32, load=100000, win=30`, the whole view has fewer than 2,500 elements.

- [ ] **Step 2: Run them.** `npm run build && npm run test:e2e`. Expected: any that fail show a real layout, wiring or weight problem; those that pass at once are kept as guards, and the report says which.

- [ ] **Step 3: Implement.**
  - At container width ≤ 560 px, row labels go above their row, and the filter and window buttons wrap.
  - Tour, toolbar step: add PT "Mapa, Comparar e Linha do tempo são três formas de ver a mesma execução." EN "Map, Compare and Timeline are three ways to see the same run."
  - README: `mode` gains `timeline`; new rows for `win` and `rec`; one paragraph on the mode with an example link; the limits of `default` and `profile` with their source.

- [ ] **Step 4: Verify everything.** `npx vitest run --maxWorkers=3`, `npm run check`, `npm run build`, `npm run test:e2e`. Expected: all pass, 0 errors and 0 warnings.

- [ ] **Step 5: Commit.** `feat: timeline layout, tour and docs, with e2e`

---

## Before the final review

- Open the preview at `mode=timeline` and check, in PT and EN, desktop and 375 px: the traditional lane at 21.6 s with each recording; native; ZGC with 1 GB and 100,000 req/s; 32 CPUs with 100,000 req/s while playing at 1x; the build; the end of the run; reduced motion. Expected: no console errors, no horizontal overflow, playback without visible stutter.
