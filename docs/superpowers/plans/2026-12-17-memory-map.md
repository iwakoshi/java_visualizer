# Memory Map Zoom Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Memory block zoomable, with four live bands (Metaspace, Code cache, Thread stacks, Heap in a sawtooth) driven by a pure engine model.

**Architecture:** A pure function `memoryAt` in `src/engine/memory.ts` derives each lane's memory from the timeline that `simulate` already produces (cl.load / jit.* events, per-sample method tiers, served rps). `stateAt` exposes it as `SimState.lanes[lane].memory`. The UI gets a zoom view made of four band components plus a rewritten miniature, and a pure helper for thread stacks.

**Tech Stack:** Svelte 5 runes, TypeScript 5, vitest + @testing-library/svelte (jsdom), Playwright (Chromium).

**Spec:** `docs/superpowers/specs/2026-12-17-memory-map-design.md` (§6 rules become tests; §7.1 holds the decisions taken after the builder check).

## Global Constraints

- Every user-facing string exists in PT and EN in `src/i18n/strings.ts` (keys `mem.*`); `tests/unit/i18n.test.ts` already checks parity.
- Real JDK 25 defaults shown as such: code cache 240 MB, segments non-nmethods 5.6 MB / profiled 117.2 MB / non-profiled 117.2 MB; 1 MB reserved per thread stack; heap max example 512 MB = 25% of a 2 GB machine; NewRatio 2, SurvivorRatio 8.
- Fixed heap band label: PT "coleta simplificada — o GC detalhado vem na próxima fase" / EN "simplified collection — detailed GC comes in the next phase".
- Segment by tier: 1 and 4 → `non-profiled`; 2 and 3 → `profiled`.
- No new URL parameter; `zoom=memory` must open the zoom.
- Determinism: no `Math.random`, no wall clock in the model.
- Respect reduced motion (`motionAllowed()` in `src/ui/motion.ts`) for any animation; nothing may flash.
- Layout must hold at container widths ≤ 440 px, ≤ 720 px and wider (the map's existing container queries).

## Review Focus

1. High load (`load=100000`): the eden refills many times per frame. Expect a stable display (occupancy at the instant + a growing young-GC counter), never NaN or a bar past 100%. Test in Task 1 (`never exceeds sizes at high load`).
2. Native lane: no metaspace or code cache numbers anywhere, image heap full from run t=0, no JIT blobs. Tests in Task 1 and Task 3.
3. Deopt of `PriceCalculator.total` at 40 s: the C2 blob becomes discarded, then disappears after `CODE_DISCARD_VISIBLE_MS`; a later recompilation adds new blobs. Test in Task 1.
4. Build phase and the AOT cache rejected setting: the zoom shows the "not started" note in build; rejected behaves exactly like traditional for memory. Tests in Task 1 and Task 3.
5. `-XX:TieredStopAtLevel=1` and `-TieredCompilation`: tier 1 blobs land in non-profiled; with no tiered, a method goes 0 → 4 with a single blob. Test in Task 1.

---

### Task 1: Engine memory model

**Files:**
- Create: `src/engine/memory.ts`
- Modify: `src/engine/types.ts`, `src/engine/constants.ts`, `src/engine/state.ts`
- Test: `tests/unit/memory.test.ts`

**Interfaces:**
- Produces (in `types.ts`):
  ```ts
  export type CodeSegment = 'non-nmethods' | 'profiled' | 'non-profiled';
  export interface CodeBlob { method: string; tier: 1 | 2 | 3 | 4; segment: Exclude<CodeSegment, 'non-nmethods'>; discarded: boolean }
  export interface MemoryState {
    metaspaceMb: number | null;                       // null on native
    codeCache: {
      usedMb: Record<CodeSegment, number>;
      blobs: CodeBlob[];                              // hot methods only, oldest first
      others: Record<'profiled' | 'non-profiled', number>;  // anonymous methods compiled in each segment
    } | null;                                         // null on native
    heap: { edenMb: number; survivorMb: number; oldMb: number; imageHeapMb: number | null; youngGcs: number; allocatedMb: number };
  }
  ```
  and `memory: MemoryState | null` on each `SimState['lanes'][LaneId]` (null during the build phase).
- Produces (in `memory.ts`): `export function memoryAt(lane: LaneTimeline, s: Scenario, p: Params, simMs: number): MemoryState` (run clock; caller passes null-handling for build) and `export const SEGMENT_OF: Record<1|2|3|4, 'profiled'|'non-profiled'>`.
- Produces (in `constants.ts`, values verbatim):
  ```ts
  export const HEAP_MAX_MB = 512;
  export const YOUNG_MB = HEAP_MAX_MB / 3;          // NewRatio=2
  export const EDEN_MB = YOUNG_MB * 0.8;            // SurvivorRatio=8
  export const SURVIVOR_MB = YOUNG_MB * 0.1;        // each of the two
  export const OLD_MB = HEAP_MAX_MB - YOUNG_MB;
  export const CODE_SEGMENT_MB = { 'non-nmethods': 5.6, profiled: 117.2, 'non-profiled': 117.2 } as const;
  export const NON_NMETHODS_USED_MB = 2.4;          // interpreter + stubs, from boot
  export const CODE_BLOB_KB = { 1: 6, 2: 8, 3: 10, 4: 14 } as const;
  export const CODE_DISCARD_VISIBLE_MS = 5000;
  export const METASPACE_BASE_MB = 4;
  export const METASPACE_PER_BEAN_MB = 0.06;
  export const ALLOC_PER_REQUEST_KB = 20;
  export const START_ALLOC_PER_BEAN_MB = { traditional: 0.8, 'traditional-aot': 0.36, 'quarkus-jvm': 0.15, native: 0 } as const;
  export const START_LIVE_FRACTION = 0.25;          // share of the start allocation that ends in old
  export const OLD_CEILING_FRACTION = 0.6;          // old converges to this share of OLD_MB
  export const OLD_GC_SCALE = 40;                   // young GCs for old to cover ~63% of the way to the ceiling
  export const SURVIVOR_FILL = 0.4;
  export const IMAGE_HEAP_BASE_MB = 6;
  export const IMAGE_HEAP_PER_BEAN_MB = 0.05;
  export const STACK_RESERVED_MB = 1;
  ```
  `START_ALLOC_PER_BEAN_MB['traditional-aot']` applies only when `cacheAccepted('traditional-aot', p)`; rejected uses the traditional value.

- [ ] **Step 1: Write the failing tests** in `tests/unit/memory.test.ts`, using `simulate(SCENARIOS.orders, {...DEFAULT_PARAMS, ...})` and `memoryAt`:
  - `metaspace grows with loaded classes and stops` — at run 0 equals `METASPACE_BASE_MB`; at `readyMs` equals `METASPACE_BASE_MB + METASPACE_PER_BEAN_MB * beans`; equal at `readyMs` and at `runEndMs`; non-decreasing over 50 sampled instants. Native: `metaspaceMb === null` and `codeCache === null`.
  - `one live blob per compiled hot method, in its segment` — at `runEndMs` for traditional, each hot method with tier ≥ 1 in the last sample has exactly one non-discarded blob, with `segment === SEGMENT_OF[tier]`.
  - `blobs become discarded on tier-up and deopt, then leave` — for traditional, right after `PriceCalculator.total`'s `jit.compiled` tier 4 there is a discarded tier-3 blob for it; `CODE_DISCARD_VISIBLE_MS` later it is gone. Right after its `jit.deopt` the tier-4 blob is discarded.
  - `AOT cache accepted uses tier 2 in profiled; rejected equals traditional` — accepted: some blob has tier 2 in `profiled`; rejected: `memoryAt` deep-equals traditional's at 10 instants.
  - `stop at level 1 and no tiered` — `tieredStopAtLevel: 1`: blobs only tier 1 in non-profiled; `tieredCompilation: false`: blobs only tier 4.
  - `code cache never exceeds segment sizes` — with `beans: 2000, load: 100000`, `usedMb[seg] <= CODE_SEGMENT_MB[seg]` everywhere; `usedMb['non-nmethods'] === NON_NMETHODS_USED_MB`.
  - `heap sawtooth matches allocation` — `youngGcs === Math.floor(allocatedMb / EDEN_MB)` and `edenMb` is close to `allocatedMb - youngGcs * EDEN_MB` (`toBeCloseTo`, 6); at least 3 young GCs by `runEndMs` at default params for every lane.
  - `never exceeds sizes at high load` — `load: 100000, beans: 2000`: eden ≤ `EDEN_MB`, survivor ≤ `SURVIVOR_MB`, old ≤ `OLD_MB * OLD_CEILING_FRACTION`, all finite and ≥ 0.
  - `old is monotonic` — non-decreasing over 50 instants for each lane.
  - `start allocation order` — `allocatedMb` at `readyMs` (before any request): traditional > traditional-aot (accepted) > quarkus-jvm > native, and native `≈ 0` while `imageHeapMb === IMAGE_HEAP_BASE_MB + IMAGE_HEAP_PER_BEAN_MB * beans`; `imageHeapMb === null` on JVM lanes.
  - `more served requests, at least as many young GCs` — at the same `simMs`, for every pair of lanes, served-request integral larger ⇒ `youngGcs` not smaller, after subtracting start allocation (compare `allocatedMb - start` ordering with `youngGcs` ordering at `runEndMs` with `load: 100000`).
  - `deterministic` — two `simulate` + `memoryAt` calls deep-equal.
  - `stateAt exposes memory` — `stateAt(...)` in the build phase has `memory === null` on every lane; in run it equals `memoryAt` for that lane.

- [ ] **Step 2: Run** `npx vitest run tests/unit/memory.test.ts` — expected FAIL (module not found).

- [ ] **Step 3: Implement** the types, constants and `memoryAt`:
  - Metaspace: `METASPACE_BASE_MB + METASPACE_PER_BEAN_MB * p.beans * (loaded cl.load events ÷ scenario classes)`.
  - Code cache: replay the lane's `jit.compiled` / `jit.deopt` events with `t ≤ simMs` for hot method ids only; on a new tier the method's previous live blob becomes discarded (remember the instant), on deopt its live blob becomes discarded; drop discarded blobs older than `CODE_DISCARD_VISIBLE_MS`. `others` counts anonymous ids (`anon-*`) in the current sample by `SEGMENT_OF[tier]` (tier 0 counts nowhere). `usedMb` = blobs (live and discarded) + others, at `CODE_BLOB_KB` / 1024, capped at `CODE_SEGMENT_MB`; non-nmethods fixed at `NON_NMETHODS_USED_MB`.
  - Heap: start allocation `START_ALLOC_PER_BEAN_MB[lane] * beans`, spread linearly over `[0, readyMs]`; request allocation = Σ over samples with `readyMs ≤ t ≤ simMs` of `min(p.load, rps) * SIM_STEP_MS / 1000 * ALLOC_PER_REQUEST_KB / 1024`. Use a prefix-sum array cached in a `WeakMap<LaneTimeline, …>` so each call is a binary search. `youngGcs = floor(allocated / EDEN_MB)`, eden = remainder; survivor = `youngGcs > 0 ? SURVIVOR_FILL * SURVIVOR_MB : 0`; old = `startOld + (ceiling − startOld)(1 − e^(−youngGcs / OLD_GC_SCALE))` with `startOld = min(ceiling, START_LIVE_FRACTION * startAlloc * progressOfStart)` and `ceiling = OLD_CEILING_FRACTION * OLD_MB` (keep it monotonic through the start too). Native: `imageHeapMb` from the constants, everything else as JVM lanes with its own samples.
  - `state.ts`: `memory: phase === 'run' ? memoryAt(lane, s, tl.params, simMs) : null` (drop the `void s`).

- [ ] **Step 4: Run** `npx vitest run` and `npm run check` — expected all pass, 0 errors (update any existing test that builds a `SimState` literal).

- [ ] **Step 5: Commit** `git commit -m "feat: engine model for the memory map"` (with the files above).

---

### Task 2: Thread stacks data

**Files:**
- Modify: `src/engine/types.ts` (`HotMethod.stack?: string[]`), `src/scenarios/orders/scenario.ts`
- Create: `src/ui/map/stacks.ts`
- Test: `tests/unit/stacks.test.ts`

**Interfaces:**
- Consumes: `SimState`, `activeMethodId(s, lastEvents)` from `src/ui/map/activeMethod.ts`, `busyCompilerThreads` and `splitWaiting` from `src/ui/map/threads.ts`.
- Produces:
  ```ts
  export type Frame = { label: string; kind: 'app' | 'jvm' | 'compile' };
  export interface ThreadStack { thread: string; kind: 'main' | 'app' | 'jit-c1' | 'jit-c2' | 'gc'; frames: Frame[]; reservedMb: number }
  export function threadStacks(state: SimState, lane: LaneId, s: Scenario, tl: Timeline): ThreadStack[]
  ```
  frames ordered bottom (outermost) → top.
- Scenario data (the request enters at `OrderService.process`, the scenario's entry point): `stack` for `PriceCalculator.total` = `['OrderService.process']`, `Item.price` = `['OrderService.process', 'PriceCalculator.total']`; `OrderService.process` has no `stack`.

- [ ] **Step 1: Write the failing tests:**
  - `before ready only main` — at a run instant before `readyMs`: one stack, thread `main`, kind `main`, top frame label equals the active segment's step (`cl.scan`, `reflection`, `di.wire` or `jvm.boot` → i18n-free ids, the UI translates), `reservedMb === STACK_RESERVED_MB`.
  - `after ready one stack per thread` — length equals `state.lanes[lane].threads.length`, every `reservedMb === STACK_RESERVED_MB`.
  - `workers show the request frames ending in the active method` — frames' labels equal `[...hot.stack, hot.id]` for the active method.
  - `busy compiler threads show what they compile, idle ones are empty` — busy count from `busyCompilerThreads`; each busy one has one `compile` frame; others `frames.length === 0`.
  - `native has no compiler threads` — no `jit-*` stacks.
  - `method without stack shows only itself`.
- [ ] **Step 2: Run** `npx vitest run tests/unit/stacks.test.ts` — FAIL.
- [ ] **Step 3: Implement** `threadStacks` (compile frame label: the most recent `jit.enqueue` method among `lastEvents`, else `'…'`), add `stack` to the type and the scenario.
- [ ] **Step 4: Run** `npx vitest run` and `npm run check` — pass.
- [ ] **Step 5: Commit** `feat: thread stack frames for the memory map`.

---

### Task 3: Memory zoom: Metaspace and Code cache bands, zoomable block

**Files:**
- Create: `src/ui/map/memory/MemoryZoom.svelte`, `src/ui/map/memory/MetaspaceBand.svelte`, `src/ui/map/memory/CodeCacheBand.svelte`, `src/ui/map/memory/Band.svelte` (shared frame: title, used/reserved, caption, source link)
- Modify: `src/ui/map/MapView.svelte` (memory `zoomable: true`), `src/ui/map/blocks/MemoryBlock.svelte` (zoomed → `MemoryZoom`), `src/i18n/strings.ts`, `tests/unit/map.test.ts` if it asserts memory is not zoomable
- Test: `tests/unit/memoryZoom.test.ts`

**Interfaces:**
- Consumes: `SimState.lanes[lane].memory` (Task 1), `CODE_SEGMENT_MB`, `SEGMENT_OF`.
- Produces: `MemoryZoom` with props `{ lane: LaneId }`, rendering `data-testid` `mem-metaspace`, `mem-codecache`, `mem-stacks`, `mem-heap` (the last two as placeholders filled by Task 4), and `mem-not-started` in the build phase. Code blobs carry `data-testid="blob"` with `data-segment`, `data-tier`, `data-discarded`.
- Sources: metaspace and stacks → `https://docs.oracle.com/en/java/javase/25/docs/specs/man/java.html`; code cache → `https://openjdk.org/jeps/197`; heap → `https://docs.oracle.com/en/java/javase/25/gctuning/`.

- [ ] **Step 1: Write the failing tests** (render `MapView` with `zoom: 'memory'`, seek like `tests/unit/zooms.test.ts`):
  - `memory tile has a zoom button` and `zoom=memory opens the four bands`.
  - `build phase shows not started` (`mem-not-started`; native shows the native wording).
  - `metaspace shows MB and app classes; native says it came from the build` (reuse `MovedToBuild` wording/pattern).
  - `code cache lists segments with JDK 25 sizes` (text contains `240`, `5.6`, `117.2` in EN number format, PT uses `5,6`).
  - `compiled hot methods appear in their segment; discarded ones are marked` (after PriceCalculator.total tier 4: a `blob` with `data-tier="4"` in non-profiled and a discarded `data-tier="3"`).
  - `AOT cache lane shows tier 2 blobs in profiled`.
  - `others line shows the count of other compiled methods`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** the components and `mem.*` strings (band captions in PT/EN taken from spec §5.2).
- [ ] **Step 4: Run** `npx vitest run` and `npm run check` — pass.
- [ ] **Step 5: Commit** `feat: memory zoom with metaspace and code cache`.

---

### Task 4: Stacks and Heap bands, live miniature

**Files:**
- Create: `src/ui/map/memory/StacksBand.svelte`, `src/ui/map/memory/HeapBand.svelte`
- Modify: `src/ui/map/memory/MemoryZoom.svelte`, `src/ui/map/blocks/MemoryBlock.svelte` (miniature: four thin bars with values; static `HEAP` array and the "illustrative" label removed), `src/i18n/strings.ts`, `tests/unit/map.test.ts`
- Test: `tests/unit/memoryZoom.test.ts` (extend)

**Interfaces:**
- Consumes: `threadStacks` (Task 2), `memory.heap` (Task 1), heap constants.
- Produces: stacks band with one `data-testid="stack"` per `ThreadStack` (`data-thread`), horizontally scrollable below a minimum column width; heap band with `data-testid` `heap-eden`, `heap-survivor`, `heap-old`, `heap-image` (native only), `heap-gcs`, and the fixed simplification label.

- [ ] **Step 1: Write the failing tests:**
  - `one stack column per thread, each 1 MB reserved; main only before ready`.
  - `worker stack ends in the active method`.
  - `heap shows the example max and the simplification label` (PT and EN exact strings from Global Constraints).
  - `eden width follows edenMb and the GC counter follows youngGcs` (compare `style` width percentage with `edenMb / EDEN_MB`).
  - `native shows a full image heap; JVM lanes do not`.
  - `miniature shows four live values and no illustrative label` (in `map.test.ts`).
  - `reduced motion: no transitions on heap bars` (stub `matchMedia` as other tests do).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** Bars animate width with a CSS transition only when motion is allowed and the bar is growing; a drop (young GC) snaps without transition.
- [ ] **Step 4: Run** `npx vitest run`, `npm run check` — pass.
- [ ] **Step 5: Commit** `feat: stacks and heap bands, live memory miniature`.

---

### Task 5: Embed e2e

**Files:**
- Modify: `tests/e2e/embed.spec.ts`
- Test: e2e

- [ ] **Step 1: Write the e2e test** `zoom=memory shows the four bands`: open `embed.html?zoom=memory&lane=traditional&t=30000`, expect `mem-metaspace`, `mem-codecache`, `mem-stacks`, `mem-heap` visible, and no console errors.
- [ ] **Step 2: Run** `npm run build && npm run test:e2e` — the new test passes (the zoom exists after Task 3/4); if it fails, fix the cause.
- [ ] **Step 3: README:** no change: the `zoom` row already lists `memory`.
- [ ] **Step 4: Run** the full gate: `npm test`, `npm run check`, `npm run build`, `npm run test:e2e` — all green.
- [ ] **Step 5: Commit** `test: e2e for the memory zoom`.
