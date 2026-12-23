# Threads and Safepoints Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the reader switch the app between platform and virtual threads, add a wait per request, see the thread pool cap throughput, and see every GC pause split into "reaching the safepoint" and "stopped".

**Architecture:**
- A new pure module `src/engine/threads.ts` holds the pool limit, the in-flight counts (Little's law) and the illustrative thread sample.
- `createGcLoop.step` takes the lower of the CPU limit and the pool limit. Samples keep both, plus the capacity without the pause cut.
- `stateAt` turns those into carriers, mounted virtual threads, waiting counts and pause stages. The UI only reads the state.

**Tech Stack:** Svelte 5 runes, TypeScript 5, vitest + @testing-library/svelte (jsdom), Playwright (Chromium).

**Spec:** `docs/superpowers/specs/2026-12-23-threads-safepoints-design.md`. The §6 rules become tests; the §7 decisions are binding.

## Global Constraints

- New params: `threads: 'platform' | 'virtual'` (URL `threads=`, default `platform`) and `ioMs: number` (URL `io=`, integer 0..1000, default 0). Invalid values fall back to the default; out-of-range values clamp.
- With the defaults, samples, events, durations and summaries stay identical to today's, except for the new `safepointMs` field (rule 1).
- Pool: 200 platform threads in every lane, whatever the CPU count. No pool limit when `ioMs` is 0 or threads are virtual.
- Capacity = min(CPU limit, pool limit) × (1 − paused share). The CPU limit already includes concurrent GC and barriers, which never reduce the pool limit.
- `gc.stall` is not a safepoint: no `safepointMs`, no arriving stage.
- On screen, the arriving stage lasts min(100 story ms, a third of the displayed pause).
- Carriers: exactly one per active CPU, named `ForkJoinPool-1-worker-N`.
- Determinism: no `Math.random` and no wall clock in the engine or in the thread sample.
- Every user-facing string exists in PT and EN in `src/i18n/strings.ts`. Illustrative things are labelled as such.
- Respect `motionAllowed()` and `prefers-reduced-motion`. The layout holds at container widths ≤ 440 px, ≤ 720 px and wider.
- Never push. Commit only on `feat/threads-safepoints`.

## Review Focus

1. **`cores=256&io=50&load=100000`:** more busy cores than sampled threads. Expect unique names on cores, no core index past the CPUs, a finite list. Test in Task 4.
2. **`load=1&io=1000`:** one request in flight or fewer. Expect whole non-negative counts and no NaN. Test in Task 2.
3. **A long Serial full GC with `io=50`:** the waiting total must not drop to 0 during the pause. Test in Task 4.
4. **`io=1` with platform threads:** the ceiling (200,000 req/s) is far above every curve. The line hides and the curves keep their scale. Test in Task 6.
5. **Virtual threads with one CPU while the JIT compiles:** the only carrier has no core. It counts as waiting for a core, not as idle. Test in Task 4.

---

### Task 1: Params, URL and flags

**Files:**
- Create: `tests/unit/threadsCompat.test.ts`
- Modify: `src/engine/types.ts`, `src/engine/constants.ts`, `src/embed/params.ts`, `src/flags/rules.ts`, `src/ui/panels/FlagsPanel.svelte`, and every test that writes a full `Params` literal (`grep -rln "aotCache: 'accepted'" tests`)
- Test: `tests/unit/params.test.ts`, `tests/unit/flags.test.ts`

**Interfaces:**
- Produces:
  - `export type AppThreads = 'platform' | 'virtual'`; `Params.threads: AppThreads`; `Params.ioMs: number`
  - `APP_POOL_THREADS = 200` in constants.ts
  - `CONFIG_KEYS` gains `'threads'` and `'io'`, after `'ram'`

- [ ] **Step 1: Freeze today's output, before touching `src`.** Write `threadsCompat.test.ts`. For each case below, simulate and hash (FNV-1a, 32-bit, over JSON) this projection of every lane: `readyMs`, `segments`, `events` with `safepointMs` removed from `data`, and `throughput`, with numbers rounded to 6 decimals.

```ts
const CASES: Partial<Params>[] = [
  {},
  { gc: 'serial', ramGb: 1, load: 20000 },
  { gc: 'zgc', cores: 2, load: 100000 },
  { tieredCompilation: false, cores: 1 },
];
// one inline literal per case, recorded from the current code
it.each(CASES.map((c, i) => [i, c] as const))('case %i is unchanged (rule 1)', (i, c) => {
  expect(fingerprint({ ...DEFAULT_PARAMS, ...c })).toBe(EXPECTED[i]);
});
```

- [ ] **Step 2: Record and commit the hashes.** Run `npx vitest run tests/unit/threadsCompat.test.ts`, put the four hashes in `EXPECTED`, run it again. Expected: PASS, 4 tests. Commit: `test: freeze the engine output before the threads phase`. **These hashes never change in later tasks.**

- [ ] **Step 3: Write the failing tests**

```ts
// params.test.ts
it('parses threads and io, with fallback and clamping', () => {
  const p = (q: string) => parseConfig(new URLSearchParams(q), ['orders']).params;
  expect(p('')).toMatchObject({ threads: 'platform', ioMs: 0 });
  expect(p('threads=virtual&io=50')).toMatchObject({ threads: 'virtual', ioMs: 50 });
  expect(p('threads=green&io=abc')).toMatchObject({ threads: 'platform', ioMs: 0 });
  expect(p('io=-5').ioMs).toBe(0);
  expect(p('io=5000').ioMs).toBe(1000);
  expect(p('io=12.6').ioMs).toBe(13);
});
it('serializes threads and io only when not default, and round-trips them', () => {
  const c = parseConfig(new URLSearchParams('threads=virtual&io=50'), ['orders']);
  expect(toQuery(c)).toBe('threads=virtual&io=50');
  expect(toQuery(parseConfig(new URLSearchParams(), ['orders']))).toBe('');
});

// flags.test.ts
const flag = (over: Partial<Params>, name: string) => computeFlags({ ...DEFAULT_PARAMS, ...over }).find((f) => f.flag === name);
it('virtual threads show the scheduler properties, platform threads the server pool', () => {
  expect(flag({ threads: 'virtual' }, 'jdk.virtualThreadScheduler.parallelism')?.value).toBe('4');
  expect(flag({ threads: 'virtual' }, 'jdk.virtualThreadScheduler.maxPoolSize')?.value).toBe('256');
  expect(flag({ threads: 'virtual' }, 'server.tomcat.threads.max')).toBeUndefined();
  expect(flag({}, 'server.tomcat.threads.max')?.value).toBe('200');
  expect(flag({}, 'jdk.virtualThreadScheduler.parallelism')).toBeUndefined();
});
it('loop safepoint flags follow the collector', () => {
  for (const gc of ['g1', 'zgc'] as const) {
    expect(flag({ gc }, 'UseCountedLoopSafepoints')?.value).toBe('true');
    expect(flag({ gc }, 'LoopStripMiningIter')?.value).toBe('1000');
  }
  for (const gc of ['serial', 'parallel'] as const) {
    expect(flag({ gc }, 'UseCountedLoopSafepoints')?.value).toBe('false');
    expect(flag({ gc }, 'LoopStripMiningIter')?.value).toBe('0');
  }
});
it('the cpu zoom includes the loop safepoint flags; they do not apply to native', () => {
  const f = flag({}, 'LoopStripMiningIter')!;
  expect(inFocus('cpu', f)).toBe(true);
  expect(appliesTo('native', f)).toBe(false);
});
```

- [ ] **Step 4: Run them and see them fail.** `npx vitest run tests/unit/params.test.ts tests/unit/flags.test.ts`. Expected: FAIL in the new tests only.

- [ ] **Step 5: Implement.**
  - Loop flags have `area: 'jit'` and source `derived` for G1/ZGC, `default` for Serial/Parallel. `inFocus('cpu', …)` accepts them by name, as it does `CICompilerCount`.
  - Scheduler and pool flags have `area: 'cpu'` and source `default` (`maxPoolSize` = max(active CPUs, 256)).
  - Rules (PT; write the EN equivalent):
    - `parallelism`: "Quantas carriers executam as threads virtuais: por padrão, uma por CPU ativa."
    - `maxPoolSize`: "Limite de carriers quando o escalonador precisa compensar uma que ficou bloqueada: máx(parallelism, 256)."
    - `server.tomcat.threads.max`: "Padrão do servidor, não da JVM: 200 threads no Tomcat. No Quarkus o equivalente é quarkus.thread-pool.max-threads = máx(8 × CPUs, 200). A simulação usa 200 em todas as pistas."
    - Loop flags, G1/ZGC: "Laços contados compilados pelo C2 checam o safepoint a cada 1000 iterações: um laço longo não segura a pausa."
    - Loop flags, Serial/Parallel: "Laços contados compilados pelo C2 podem rodar sem checar o safepoint: um laço longo atrasa a chegada, e todas as outras threads esperam."

- [ ] **Step 6: Verify and commit.** `npm test` and `npm run check` green. Commit: `feat: threads= and io= params with their flags`.

---

### Task 2: Pool limit in the throughput loops

**Files:**
- Create: `src/engine/threads.ts`, `tests/unit/threads.test.ts`
- Modify: `src/engine/throughput.ts`, `src/engine/jit.ts`, `src/engine/simulate.ts`, `src/engine/types.ts`

**Interfaces:**
- Consumes: `Params.threads`, `Params.ioMs`, `APP_POOL_THREADS`.
- Produces:

```ts
// types.ts: LaneSample and ThroughputSample gain
cpuRps: number;    // the CPU limit alone, pauses included (today's rps); 0 before readyMs
liveRps: number;   // rps without the pause cut: what the app serves between pauses; 0 before readyMs
cpuUs: number;     // CPU µs per request with the current tiers; 0 before readyMs

// threads.ts
export function poolCapacityRps(p: Params, cpuUs: number): number;   // Infinity when virtual or ioMs = 0
export function poolCeilingRps(ioMs: number): number | null;         // 200 × 1000 / ioMs, null when 0
export interface InFlight {
  total: number; onCpu: number; waiting: number;
  excessRps: number;                      // offered load above liveRps
  limit: 'load' | 'pool' | 'cpu';         // what bounds the served rate
}
export function inFlight(p: Params, x: { liveRps: number; cpuUs: number }): InFlight;
```

- [ ] **Step 1: Write the failing tests** (`const at = (l: LaneTimeline) => l.samples.filter((x) => x.t >= 60000)`)

```ts
it('no wait: virtual equals platform in every lane (rule 2)', () => {
  for (const cores of [1, 4, 256]) {
    const a = sim({ cores, load: 100000 }), b = sim({ cores, load: 100000, threads: 'virtual' });
    a.lanes.forEach((l, i) => { expect(b.lanes[i].samples).toEqual(l.samples); expect(b.lanes[i].events).toEqual(l.events); });
  }
});
it.each(['g1', 'zgc', 'parallel', 'serial'] as const)('io=50 caps platform between 3900 and 4000 with %s (rule 3)', (gc) => {
  for (const l of sim({ ioMs: 50, load: 10000, gc }).lanes) for (const x of at(l)) {
    expect(x.liveRps).toBeGreaterThan(3900);
    expect(x.liveRps).toBeLessThan(4000);
  }
});
it('virtual: the wait does not change capacity (rule 4)', () => {
  const a = sim({ threads: 'virtual', load: 10000 }), b = sim({ threads: 'virtual', load: 10000, ioMs: 50 });
  a.lanes.forEach((l, i) => expect(b.lanes[i].throughput).toEqual(l.throughput));
});
it('a longer wait never raises the pool limit (rule 5)', () => {
  const caps = [1, 5, 50, 200, 1000].map((ioMs) => poolCapacityRps({ ...DEFAULT_PARAMS, ioMs }, 67));
  expect([...caps].sort((a, b) => b - a)).toEqual(caps);
});
it('when the CPU is the lower limit both kinds tie (rule 6)', () => {
  const a = sim({ ioMs: 1, load: 100000 }), b = sim({ ioMs: 1, load: 100000, threads: 'virtual' });
  a.lanes.forEach((l, i) => expect(b.lanes[i].throughput).toEqual(l.throughput));
});
it('in-flight counts follow Little\'s law (rule 7)', () => {
  const p = { ...DEFAULT_PARAMS, ioMs: 50, load: 10000 };
  const cap = poolCapacityRps(p, 67);
  expect(inFlight(p, { liveRps: cap, cpuUs: 67 })).toMatchObject({ total: 200, onCpu: 1, waiting: 199, limit: 'pool' });
  expect(inFlight({ ...p, threads: 'virtual' }, { liveRps: 59000, cpuUs: 67 }))
    .toEqual({ total: 501, onCpu: 1, waiting: 500, excessRps: 0, limit: 'load' });
  expect(inFlight({ ...p, threads: 'virtual', load: 100000 }, { liveRps: 59000, cpuUs: 67 })).toMatchObject({ onCpu: 4, limit: 'cpu', excessRps: 41000 });
});
it('a near-idle app has whole, non-negative counts', () => {
  expect(inFlight({ ...DEFAULT_PARAMS, load: 1, ioMs: 1000 }, { liveRps: 199, cpuUs: 67 })).toMatchObject({ total: 1, onCpu: 1, waiting: 0 });
});
it('the warm label follows the CPU, not the pool (decision 8)', () => {
  const warmAt = (over: Partial<Params>) => laneOf(sim(over), 'traditional').segments.find((x) => x.label === 'warm')!.start;
  expect(warmAt({ ioMs: 50, load: 3000 })).toBe(warmAt({ load: 3000 }));
});
```

- [ ] **Step 2: Run them and see them fail.** `npx vitest run tests/unit/threads.test.ts`. Expected: FAIL, module not found.

- [ ] **Step 3: Implement.**
  - In `createGcLoop.step`, get `cpuUs` from `1e6 / capacityAt(1)`; the `capacityAt` signature stays.
  - Compute the limits once per share of the step: with `share = max(0, 1 − pausedMs/50)` for `cpuRps` and `rps`, and with `share = 1` for `liveRps`. For each: `pool = poolCapacityRps × share`, `running = capacityAt(cpus) × share`, barrier share `g.barrier × min(1, min(load, pool) / running)`, `cpu = running × (1 − barrier)`, result `min(cpu, pool)`. With no pool limit this is today's arithmetic, in the same order, so rule 1 holds to the last bit. `poolCapacityRps` is `Infinity` then, and `Infinity × 0` is NaN in a fully paused step: skip the multiplication when there is no limit.
  - `inFlight`: `served = min(load, liveRps)`; `onCpu = served > 0 ? clamp(⌈served × cpuUs / 1e6⌉, 1, active CPUs) : 0`; `total = max(onCpu, round(served × (ioMs + cpuUs / 1000) / 1000))`, capped at 200 with platform threads; `waiting = total − onCpu`.
  - `warmupSegments` reads `cpuRps` for both the peak and the 95% test.

- [ ] **Step 4: Verify and commit.** `npm test` green, including `threadsCompat` with untouched hashes. Commit: `feat: thread pool limit on throughput`.

---

### Task 3: Safepoint stages of a pause

**Files:**
- Modify: `src/engine/constants.ts`, `src/engine/gc.ts`, `src/engine/types.ts`, `src/engine/state.ts`
- Create: `tests/unit/safepoint.test.ts`
- Modify tests: `tests/unit/gcState.test.ts`, `tests/unit/zooms.test.ts`, `tests/unit/gc.test.ts`, where they inspect threads right at a pause's start

**Interfaces:**
- Produces:
  - constants: `SAFEPOINT_MS = { serial: 0.2, parallel: 0.2, g1: 0.2, zgc: 0.1 } as const` (illustrative) and `SAFEPOINT_STORY_MS = 100`
  - every event with `data.pause === true` has `data.safepointMs`, a part of `durationMs`, which does not change
  - `GcState.pause` gains `stage: 'arriving' | 'stopped'` and `safepointMs: number | null` (null for `gc.stall`)

- [ ] **Step 1: Write the failing tests**

```ts
it('every GC pause has a safepoint part shorter than the pause; stalls have none (rule 8)', () => {
  for (const gc of ['serial', 'parallel', 'g1', 'zgc'] as const)
    for (const l of sim({ gc, ramGb: 1, load: 20000 }).lanes)
      for (const e of l.events.filter((x) => x.data.pause === true)) {
        expect(e.data.safepointMs).toBeGreaterThan(0);
        expect(Number(e.data.safepointMs)).toBeLessThan(Number(e.data.durationMs));
      }
});
it('workers stop one by one, then the GC threads take the cores (rule 9)', () => {
  const { tl, from } = firstShownPause('traditional', { gc: 'parallel', ramGb: 1, load: 20000 });
  let last = -1;
  for (let ms = from; ms < from + 100; ms += 5) {
    const st = stateAt(tl, s, ms).lanes.traditional;
    expect(st.gc.pause!.stage).toBe('arriving');
    expect(st.threads.some((t) => t.kind === 'gc' && t.core !== null)).toBe(false);
    const stopped = st.threads.filter((t) => t.paused).length;
    expect(stopped).toBeGreaterThanOrEqual(last);
    last = stopped;
  }
  const st = stateAt(tl, s, from + 110).lanes.traditional;
  expect(st.gc.pause!.stage).toBe('stopped');
  expect(st.threads.filter((t) => t.kind === 'app').every((t) => t.paused && t.core === null)).toBe(true);
  expect(st.threads.some((t) => t.kind === 'gc' && t.core !== null)).toBe(true);
});
it('an allocation stall has no arriving stage', () => { /* the synthetic timeline of gcStall.test.ts: stage 'stopped' at its first ms, safepointMs null */ });
```

`firstShownPause` finds the first run story ms (step 1) where `gc.pause` is not null, and returns it with the timeline.

- [ ] **Step 2: Run them and see them fail.** `npx vitest run tests/unit/safepoint.test.ts`.

- [ ] **Step 3: Implement in `state.ts`.**
  - The window is `[from, from + min(SAFEPOINT_STORY_MS, (until − from) / 3))`.
  - During it, threads claim cores in today's no-pause order (JIT, concurrent GC, workers). Of `n` app threads, the first `⌊progress × (n + 1)⌋` are then `paused` with `core: null`. The pause's own GC threads are left out of the list.
  - After it, today's pause code applies unchanged.
  - A ZGC concurrent cycle's ZWorkers already on cores in the arriving stage are concurrent work, not the pause's, so rule 9's check uses `parallel`.

- [ ] **Step 4: Update the older tests** that look at threads at a pause's first ms: sample past the arriving window. Change no other expectation.

- [ ] **Step 5: Verify and commit.** `npm test` green, `threadsCompat` untouched. Commit: `feat: split GC pauses into reaching the safepoint and stopped`.

---

### Task 4: Carriers, mounted threads and waiting counts in the state

**Files:**
- Modify: `src/engine/threads.ts`, `src/engine/types.ts`, `src/engine/state.ts`, `src/ui/map/threads.ts`, `src/ui/map/stacks.ts`
- Test: `tests/unit/threads.test.ts`, `tests/unit/stacks.test.ts`

**Interfaces:**
- Consumes: `inFlight`, `InFlight`, sample fields (Task 2); pause stages (Task 3).
- Produces:

```ts
// types.ts: a thread gains
mounted?: string;   // virtual thread running on this carrier
idle?: true;        // a carrier with nothing to run: not waiting for a core
// SimState lane gains (null when ioMs = 0 or the lane is not ready)
flight: (InFlight & { threads: AppThreads; sample: SampledThread[] }) | null;
export interface SampledThread { name: string; place: 'ready' | 'cpu' | 'waiting' }

// threads.ts
export const SAMPLE_MAX = 12;
export const SAMPLE_TICK_MS = 400;   // story ms between moves
/** The first `onCpu` names are the ones on the cores, in core order. */
export function sampleThreads(f: InFlight, kind: AppThreads, storyMs: number): { sample: SampledThread[]; onCpu: string[] };
```

- [ ] **Step 1: Write the failing tests**

```ts
const at = (over: Partial<Params>, storyMs = 30000) => { const tl = sim(over); return stateAt(tl, s, storyMs).lanes.traditional; };
it('virtual: one carrier per active CPU, each busy one with a mounted thread', () => {
  const st = at({ threads: 'virtual', load: 100000 });
  const app = st.threads.filter((t) => t.kind === 'app');
  expect(app.map((t) => t.name)).toEqual([1, 2, 3, 4].map((i) => `ForkJoinPool-1-worker-${i}`));
  expect(app.filter((t) => t.core !== null).every((t) => t.mounted)).toBe(true);
});
it('io=50 with platform threads: one busy core, the pool full, the CPU spare', () => {
  const st = at({ ioMs: 50, load: 10000 });
  expect(st.flight).toMatchObject({ total: 200, onCpu: 1, waiting: 199, limit: 'pool', threads: 'platform' });
  expect(st.threads.filter((t) => t.kind === 'app' && t.core !== null)).toHaveLength(1);
});
it('the busy worker cap of 8 is lifted when requests wait', () => {
  const st = at({ cores: 32, ioMs: 5, threads: 'virtual', load: 100000 });
  expect(st.flight!.onCpu).toBe(7);   // 100000 × 67 µs = 6.7 CPUs
  const big = at({ cores: 64, ioMs: 200, threads: 'virtual', load: 100000, tieredCompilation: true, tieredStopAtLevel: 1 });
  expect(big.threads.filter((t) => t.kind === 'app' && t.core !== null).length).toBeGreaterThan(8);
});
it('cores=256: unique names, no core past the CPUs', () => {
  const st = at({ cores: 256, ioMs: 50, load: 100000, threads: 'virtual' }, 15000);
  const names = st.threads.flatMap((t) => [t.name, ...(t.mounted ? [t.mounted] : [])]);
  expect(new Set(names).size).toBe(names.length);
  expect(st.threads.every((t) => t.core === null || t.core < 256)).toBe(true);
});
it('one CPU: a carrier that lost its core to the JIT is waiting, not idle', () => {
  const tl = sim({ cores: 1, threads: 'virtual', ioMs: 5 });
  const lane = tl.lanes.find((l) => l.lane === 'traditional')!;
  const x = lane.samples.find((y) => y.t > lane.readyMs && y.compilingThreads > 0)!;
  const st = stateAt(tl, s, toStory('run', x.t, tl) + 0.5).lanes.traditional;
  const carrier = st.threads.find((t) => t.kind === 'app')!;
  expect(carrier.core).toBeNull();
  expect(carrier.idle).toBeUndefined();
  expect(splitWaiting(st.threads, x.compilingThreads).waiting).toContain(carrier);
});
it('the waiting total survives a long pause', () => {
  const { tl } = firstShownPause('traditional', { gc: 'serial', ramGb: 1, ioMs: 50, load: 100000 });
  const lane = tl.lanes.find((l) => l.lane === 'traditional')!;
  const full = lane.samples.find((x) => x.t > lane.readyMs && x.gc.pausedMs === 50)!;
  expect(stateAt(tl, s, toStory('run', full.t, tl)).lanes.traditional.flight!.waiting).toBeGreaterThan(150);
});
it('the sample moves with the story and is deterministic (rule 10)', () => {
  const f = inFlight({ ...DEFAULT_PARAMS, threads: 'virtual', ioMs: 50, load: 10000 }, { liveRps: 59000, cpuUs: 67 });
  const a = sampleThreads(f, 'virtual', 20000);
  expect(sampleThreads(f, 'virtual', 20000)).toEqual(a);
  expect(sampleThreads(f, 'virtual', 20400).onCpu).not.toEqual(a.onCpu);
  expect(a.sample).toHaveLength(12);
  expect(a.sample.some((x) => x.place === 'ready')).toBe(false);   // the CPU is not the limit
});
it('the threads being stopped do not change names while they arrive at the safepoint', () => {
  const { tl, from } = firstShownPause('traditional', { gc: 'serial', ramGb: 1, threads: 'virtual', ioMs: 50, load: 100000 });
  const mounted = (ms: number) => stateAt(tl, s, ms).lanes.traditional.threads.filter((t) => t.mounted).map((t) => t.mounted);
  expect(mounted(from + 90)).toEqual(mounted(from));
});
it('defaults: no flight and today\'s eight workers', () => {
  const st = at({});
  expect(st.flight).toBeNull();
  expect(st.threads.filter((t) => t.kind === 'app').map((t) => t.name)).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((i) => `worker-${i}`));
});
```

If a calibrated value above is off by the model's real tier mix (the `6.7 CPUs` line), compute it from the sample's `cpuUs` in the test instead of hard-coding it.

- [ ] **Step 2: Run them and see them fail.** `npx vitest run tests/unit/threads.test.ts`.

- [ ] **Step 3: Implement.**
  - App threads: before ready, or platform with `ioMs = 0`: today's list. Virtual: active-CPU carriers; busy ones = `onCpu` (all of them when `ioMs = 0`), the rest `idle: true`, `core: null`. Platform with a wait: only the `onCpu` busy workers.
  - Sample: `n = min(12, total)` names, `vt-1…` or `worker-1…`. At `tick = ⌊storyMs / 400⌋`, a ring starting at `tick mod n`: the first `min(onCpu, n, 4)` are `cpu`; then up to 3 are `ready`, only when `limit` is `cpu`; the rest `waiting`. When `onCpu` exceeds the sampled ones, the extra cores get names from `n + 1` up.
  - With `ioMs = 0` and virtual threads, mounted names use the same ring over `2 × CPUs` names; `flight` stays null.
  - During a displayed pause the tick is the one at the pause's start. Idle carriers are never `paused`: a parked thread is already safe.
  - `splitWaiting` leaves `idle` threads out of `waiting`. `shortThread('ForkJoinPool-1-worker-3')` → `c-3`.
  - `threadStacks`: idle carriers have no frames.

- [ ] **Step 4: Verify and commit.** `npm test` and `npm run check` green. Commit: `feat: carriers, mounted threads and waiting counts in the state`.

---

### Task 5: CPU block

**Files:**
- Create: `src/ui/map/blocks/ThreadFlow.svelte` (the areas and totals; props `{ flight, lang }`)
- Modify: `src/ui/map/blocks/CpuBlock.svelte`, `src/i18n/strings.ts`
- Test: `tests/unit/zooms.test.ts`

**Interfaces:**
- Consumes: `lane.flight`, `thread.mounted`, `thread.idle`, `gc.pause.stage`, `gc.pause.safepointMs`.
- Produces test ids: `thread-flow`, `flow-ready`, `flow-cpu`, `flow-waiting`, `flow-total`, `flow-excess`, `cpu-safepoint`, `cpu-waiting-mini`.

- [ ] **Step 1: Write the failing tests** (rendered with `jvContext`, lang `pt`)
  - `io=50, load=10000`, platform: `flow-total` contains `200 de 200`, `flow-waiting` contains `199`, `flow-excess` contains `sem thread`; there is no `flow-ready`.
  - Same with virtual: `flow-total` contains `501`, all three areas exist, `flow-excess` is absent, and a core lane reads `ForkJoinPool-1-worker-1 ◂ vt-`.
  - Virtual, `io=50, load=100000`: `flow-excess` contains `acima da capacidade`, and `flow-ready` lists at least one thread.
  - Defaults: no `thread-flow`.
  - In a shown pause: at its start `cpu-safepoint` contains `Chegando ao safepoint`; 110 ms later, `Parado no safepoint`. Both show the two durations, e.g. `0,2 ms`.
  - Miniature with `io=50`: `cpu-waiting-mini` contains `199`.

- [ ] **Step 2: Run them and see them fail.**

- [ ] **Step 3: Implement.** Copy (PT / EN):
  - Areas: "Prontas para rodar" / "Ready to run"; "Na CPU" / "On the CPU" (platform), "Montadas numa carrier" / "Mounted on a carrier" (virtual); "Esperando, ainda ocupando uma thread do pool" / "Waiting, still holding a pool thread"; "Esperando, desmontadas (pilha no heap)" / "Waiting, unmounted (stack in the heap)".
  - Totals: "Pool: {n} de 200" / "Pool: {n} of 200"; "Em andamento: ≈ {n}" / "In flight: ≈ {n}".
  - Excess, pool: "Carga acima do teto: {x} req/s sem thread" / "Load above the ceiling: {x} req/s with no thread". Excess, CPU: "Carga acima da capacidade da CPU: {x} req/s" / "Load above the CPU capacity: {x} req/s".
  - Sample note: "Amostra ilustrativa de até 12 threads; os totais vêm do modelo." / "Illustrative sample of up to 12 threads; the totals come from the model."
  - Stages: "Chegando ao safepoint" / "Reaching the safepoint"; "Parado no safepoint" / "Stopped at the safepoint"; "chegada {a} ms + trabalho {b} ms" / "arrival {a} ms + work {b} ms".
  - Safepoint note: "Cada thread para na próxima checagem de safepoint. Threads esperando banco ou rede já contam como paradas e não atrasam a pausa." / "Each thread stops at its next safepoint check. Threads waiting on a database or the network already count as stopped and do not delay the pause."
  - Virtual notes: "Desde o JDK 24, synchronized quase nunca prende a thread virtual à carrier; código nativo ainda prende. O evento JFR jdk.VirtualThreadPinned mostra os casos acima de 20 ms." and "Para ligar: spring.threads.virtual.enabled=true no Spring Boot; @RunOnVirtualThread no Quarkus." with EN equivalents, linking https://docs.oracle.com/en/java/javase/25/core/virtual-threads.html.
  - The areas stack in one column at container widths ≤ 440 px. Chips reuse `.chip`; transitions are off under reduced motion.

- [ ] **Step 4: Verify and commit.** `npx vitest run tests/unit/zooms.test.ts tests/unit/i18n.test.ts tests/unit/map.test.ts`, then `npm test` and `npm run check`. Commit: `feat: thread flow and safepoint stages in the CPU block`.

---

### Task 6: Settings, compare chart and memory zoom

**Files:**
- Modify: `src/ui/panels/SettingsPanel.svelte`, `src/ui/compare/ThroughputChart.svelte`, `src/ui/map/memory/StacksBand.svelte`, `src/i18n/strings.ts`
- Test: `tests/unit/shell.test.ts`, `tests/unit/compare.test.ts`, `tests/unit/memoryZoom.test.ts`

**Interfaces:**
- Consumes: `poolCeilingRps` (Task 2), `lane.flight` (Task 4).
- Produces: `chartScale(highest: number, ceiling: number | null): { max: number; line: number | null }`, exported from `ThroughputChart.svelte`'s module script. The line shows when `ceiling ≤ 1.05 × highest`; `max` is then `max(highest, ceiling)`, otherwise `highest`.

- [ ] **Step 1: Write the failing tests**

```ts
it('the ceiling joins the scale only when it is near or below the curves', () => {
  expect(chartScale(3995, 4000)).toEqual({ max: 4000, line: 4000 });
  expect(chartScale(59000, 4000)).toEqual({ max: 59000, line: 4000 });
  expect(chartScale(59000, 200000)).toEqual({ max: 59000, line: null });
  expect(chartScale(59000, null)).toEqual({ max: 59000, line: null });
});
```

  - Compare view, `ioMs: 50`: `pool-ceiling` (the line) exists, and `pool-ceiling-text` contains `4.000 req/s` and `não a CPU`. With virtual threads the text drops `não a CPU`. With `ioMs: 1`: no line, text present. With `ioMs: 0`: neither.
  - Settings: choosing `virtual` writes `params.threads`; the wait slider updates its number on `input` and writes `params.ioMs` only on `change`. The hint `threads-hint` shows only for virtual with a zero wait. With `ioMs: 437` the slider's max is 437.
  - Memory zoom: platform with `ioMs: 50` shows `stacks-pool` with `200 threads`; virtual with `load: 10000` shows `stacks-virtual` with `500`; defaults show neither.

- [ ] **Step 2: Run them and see them fail.**

- [ ] **Step 3: Implement.** Copy (PT / EN):
  - "Threads da app" / "App threads"; "Plataforma" / "Platform"; "Virtuais" / "Virtual"; "Espera por requisição (banco, rede)" / "Wait per request (database, network)".
  - Hint: "Sem espera, threads virtuais não aumentam a vazão. Aumente a espera para ver a diferença." / "With no wait, virtual threads do not raise throughput. Increase the wait to see the difference."
  - Ceiling: "teto de 200 threads de plataforma: ≈ {x} req/s" / "ceiling of 200 platform threads: ≈ {x} req/s"; when platform and the line shows, add " · o limite aqui é o número de threads, não a CPU" / " · the limit here is the number of threads, not the CPU".
  - Stacks: "pool: até 200 threads, 1 MB reservado cada (reservado não é usado)" / "pool: up to 200 threads, 1 MB reserved each (reserved is not used)"; "≈ {n} pilhas de threads virtuais guardadas no heap" / "≈ {n} virtual thread stacks kept in the heap".
  - Slider: 0..max(200, ioMs), step 5, or step 1 when `ioMs` is above 200 or not a multiple of 5.

- [ ] **Step 4: Verify and commit.** `npm test` and `npm run check` green. Commit: `feat: thread settings, pool ceiling on the chart, stacks in the memory zoom`.

---

### Task 7: E2E, README and visual check

**Files:**
- Modify: `tests/e2e/embed.spec.ts`, `README.md` (the parameter list gains `threads` and `io`)

- [ ] **Step 1: Add the e2e tests**, each asserting no console error:
  - `?mode=map&zoom=cpu&lane=traditional&threads=virtual&io=50&load=10000&t=30&lang=en`: `thread-flow` is visible and contains `Mounted on a carrier`.
  - `?io=50&lang=en`: `pool-ceiling` is attached and `pool-ceiling-text` contains `4,000 req/s`.
  - At 360 px wide, the first URL adds no horizontal overflow beyond what `?mode=map&zoom=cpu&lane=traditional&t=30&lang=en` already has.

- [ ] **Step 2: Run everything.** `npm test`, `npm run check` and `npm run build` may run at the same time; the e2e run comes after the build. Expected: all green, 0 errors, 0 warnings.

- [ ] **Step 3: Visual check** in the dev preview, desktop and 375 px, PT and EN:
  - the CPU zoom with platform and with virtual threads (`io=50&load=10000`);
  - a pause in each stage;
  - the compare chart with `io=50` in both modes;
  - the default URL, which must look as it does today.

- [ ] **Step 4: Commit.** `docs: threads and io parameters; test: e2e for the threads phase`.
