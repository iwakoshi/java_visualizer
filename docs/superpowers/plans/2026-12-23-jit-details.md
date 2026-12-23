# JIT Details Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the reader choose how many item types the orders carry and turn inlining off, see throughput react, and see in the engine zoom what C2 inlined, which object it removed and why each deopt happened.

**Architecture:**
- The scenario states the facts about `PriceCalculator.total` (`HotMethod.c2`): its calls, its receiver types with arrival times, and the object of its loop.
- `src/engine/bets.ts` holds the pure rules (types seen, deopt reason, cost per call). `runJit` uses them.
- `src/ui/map/c2View.ts` derives the panel's state from the timeline's events and the params. `C2Panel.svelte` only renders it.
- `GiftItem` lives in a second, stable scenario object, chosen by `scenarioFor(id, itemTypes)`.

**Tech Stack:** Svelte 5 runes, TypeScript 5, vitest + @testing-library/svelte (jsdom), Playwright (Chromium), JDK 25 + Maven only to generate content.

**Spec:** `docs/superpowers/specs/2026-12-23-jit-details-design.md`. The §6 rules become tests; the §7 decisions are binding.

## Global Constraints

- New params: `itemTypes: 1 | 2 | 3` (URL `types=`, default 2) and `inlining: boolean` (URL `inline=0` turns it off, default on). Invalid values fall back to the default.
- With the defaults, samples, events, durations and summaries stay identical to today's, except for the new `reason` in `jit.deopt` data (rule 1). The hashes in `threadsCompat.test.ts` and `jitCompat.test.ts` never change once recorded.
- Arrivals in run time: `DiscountedItem` at 40,000 ms, `GiftItem` at 80,000 ms. Never moved, whatever the load or CPUs.
- Deopt reasons, verbatim: `class_check` (second type), `bimorphic_or_optimized_type_check` (third type).
- Cost factors: 2.72 for the third type, 2.4 for C2 code without inlining. Native never changes.
- The GC does not react to the iterator. Only the served throughput changes allocation.
- UI percentages say "cerca de" / "about". No text promises a lane order or a drop at 80 s.
- A deopt is described as normal C2 behaviour, never as an error.
- Determinism: no `Math.random` and no wall clock in the engine.
- Every user-facing string exists in PT and EN in `src/i18n/strings.ts` (scenario captions in `scenario.ts`). Illustrative things are labelled as such.
- Respect `prefers-reduced-motion`. The layout holds at container widths ≤ 440 px, ≤ 720 px and wider.
- Run the suite with `npx vitest run --maxWorkers=3`.
- Never push. Commit only on `feat/jit-details`.

## Review Focus

1. **`cores=1&types=3`:** C2 is still recompiling at 80 s. Expect one deopt, and a panel that explains why the third type caused none. Tests in Tasks 3 and 4.
2. **`load=100`:** the second type arrives before the first C2 compile. Expect no deopt at the compile. With `types=3`, the only deopt is the third type's. Test in Task 3.
3. **`beans=2000` on traditional (ready at 60 s):** the app serves nothing at 40 s. Expect no type listed before the app is ready, and no deopt for the second. Tests in Tasks 3 and 4.
4. **`stopAt=1&types=3&inline=0`:** C2 never runs. Expect today's `stopAt=1` numbers, no deopt, no chart text, and a panel saying C2 does not run. Tests in Tasks 3, 4 and 5.
5. **360 px wide with `types=3`:** the tree must not widen the page. Test in Task 5.

---

### Task 1: Params, URL and flags

**Files:**
- Create: `tests/unit/jitCompat.test.ts`
- Modify: `src/engine/types.ts`, `src/embed/params.ts`, `src/flags/rules.ts`, and the tests with a full `Params` literal (`flags`, `startup`, `jit`, `simulate` in `tests/unit/`)
- Test: `tests/unit/params.test.ts`, `tests/unit/flags.test.ts`

**Interfaces:**
- Produces:
  - `export type ItemTypes = 1 | 2 | 3` in `types.ts`; `Params.itemTypes: ItemTypes`; `Params.inlining: boolean`
  - `CONFIG_KEYS` gains `'types'` and `'inline'`, after `'stopAt'`
  - `computeFlags` returns `Inline` and `TypeProfileWidth`, area `jit`, after `TieredStopAtLevel`

- [ ] **Step 1: Freeze today's output, before touching `src`.** Write `jitCompat.test.ts`, with the FNV-1a function and the rounding of `threadsCompat.test.ts`. `threadsCompat` covers curves and events; this one covers what the samples hold. Per lane, hash `events` without `reason` in `data`, plus every 10th sample reduced to `t`, `cpuRps`, `liveRps`, `cpuUs`, `compilingThreads`, `heap`, `gc` and the `methods` whose id does not start with `anon-`.

```ts
const CASES: Partial<Params>[] = [
  {},
  { gc: 'serial', ramGb: 1, load: 20000 },
  { cores: 1, tieredCompilation: false },
  { tieredStopAtLevel: 1 },
];
it.each(CASES.map((c, i) => [i, c] as const))('case %i is unchanged (rule 1)', (i, c) => {
  expect(fingerprint({ ...DEFAULT_PARAMS, ...c })).toBe(EXPECTED[i]);
}, 15000);
```

- [ ] **Step 2: Record and commit the hashes.** Run `npx vitest run tests/unit/jitCompat.test.ts`, put the four hashes in `EXPECTED`, run it again. Expected: PASS, 4 tests. Commit: `test: freeze the engine output before the JIT details phase`.

- [ ] **Step 3: Write the failing tests**

```ts
// params.test.ts
it('parses types and inline, with fallback', () => {
  const p = (q: string) => parseConfig(new URLSearchParams(q), ['orders']).params;
  expect(p('')).toMatchObject({ itemTypes: 2, inlining: true });
  expect(p('types=1').itemTypes).toBe(1);
  expect(p('types=3&inline=0')).toMatchObject({ itemTypes: 3, inlining: false });
  for (const bad of ['0', '4', '2.5', 'x', '']) expect(p(`types=${bad}`).itemTypes).toBe(2);
  expect(p('inline=no').inlining).toBe(true);
});
it('round-trips types and inline, and leaves the defaults out', () => {
  const c = parseConfig(new URLSearchParams('types=3&inline=0'), ['orders']);
  expect(toQuery(c)).toBe('types=3&inline=0');
  expect(toQuery(parseConfig(new URLSearchParams('types=2&inline=1'), ['orders']))).toBe('');
});
// flags.test.ts
it('Inline is explicit only when turned off; TypeProfileWidth is the default 2', () => {
  const of = (p: Partial<Params>, flag: string) => computeFlags({ ...DEFAULT_PARAMS, ...p }).find((f) => f.flag === flag);
  expect(of({}, 'Inline')).toMatchObject({ value: 'true', source: 'default', area: 'jit' });
  expect(of({ inlining: false }, 'Inline')).toMatchObject({ value: 'false', source: 'explicit' });
  expect(of({}, 'TypeProfileWidth')).toMatchObject({ value: '2', source: 'default', area: 'jit' });
});
```

- [ ] **Step 4: Run them.** `npx vitest run tests/unit/params.test.ts tests/unit/flags.test.ts`. Expected: FAIL, the fields and flags do not exist.

- [ ] **Step 5: Implement.** Add the types, the defaults, parsing and serializing (order in the query: right after `stopAt`), and the two flags. Rule texts:
  - `Inline`: PT "Padrão ligado: o JIT copia o corpo dos métodos pequenos ou quentes para dentro de quem os chama. Desligar custa caro, porque outras otimizações dependem disso." EN "On by default: the JIT copies the body of small or hot methods into their caller. Turning it off is expensive, because other optimizations depend on it."
  - `TypeProfileWidth`: PT "Padrão 2: o perfil guarda até 2 tipos por chamada. Com 3 ou mais tipos frequentes, o C2 deixa de embutir e faz uma chamada virtual." EN "Default 2: the profile keeps up to 2 types per call. With 3 or more frequent types, C2 stops inlining and makes a virtual call."

- [ ] **Step 6: Verify.** `npx vitest run --maxWorkers=3` and `npm run check`. Expected: all pass, 0 errors and 0 warnings.

- [ ] **Step 7: Commit.** `feat: item types and inlining params, with their flags`

---

### Task 2: GiftItem in the scenario

**Files:**
- Create: `content-src/orders-app/src/main/java/com/example/orders/GiftItem.java`, `src/scenarios/orders/generated/gift-item.json` (generated)
- Modify: `content-src/scripts/extract.mjs`, `content-src/README.md`, `src/scenarios/orders/scenario.ts`, `src/scenarios/index.ts`, `src/ui/App.svelte`, `tests/unit/helpers/jv.svelte.ts`
- Test: `tests/unit/scenario.test.ts`

**Interfaces:**
- Consumes: `ItemTypes` (Task 1)
- Produces:
  - `export const ordersWithGift: Scenario` in `scenario.ts`: `orders` plus `GiftItem` in `sources`, `bytecode` and `classes` (last app class, loader `app`)
  - `export function scenarioFor(id: string, itemTypes: ItemTypes): Scenario` in `src/scenarios/index.ts`: `ordersWithGift` for `orders` with 3 types, else `SCENARIOS[id] ?? SCENARIOS[DEFAULT_SCENARIO_ID]`. It returns the same object on every call.
  - `SCENARIOS` keeps its current single entry.

- [ ] **Step 1: Write the failing tests**

```ts
it('GiftItem exists only in the app with 3 item types', () => {
  const names = (n: ItemTypes) => scenarioFor('orders', n).classes.map((c) => c.name);
  const gift = 'com.example.orders.GiftItem';
  expect(names(1)).not.toContain(gift);
  expect(names(2)).not.toContain(gift);
  expect(names(3)).toEqual([...names(2), gift]);
  expect(scenarioFor('orders', 2)).toBe(orders);
  expect(scenarioFor('orders', 3)).toBe(scenarioFor('orders', 3));
  expect(scenarioFor('nope', 2)).toBe(orders);
});
it('GiftItem has its source and a bytecode whose lines exist in it', () => {
  const s = scenarioFor('orders', 3);
  const src = s.sources.find((f) => f.path.endsWith('/GiftItem.java'))!;
  const price = s.bytecode.find((b) => b.className === 'GiftItem' && b.method === 'price')!;
  expect(src.code).toContain('extends Item');
  for (const i of price.instructions) expect(i.line).toBeLessThanOrEqual(src.code.split('\n').length);
});
```

- [ ] **Step 2: Run them.** `npx vitest run tests/unit/scenario.test.ts`. Expected: FAIL, `scenarioFor` is not exported.

- [ ] **Step 3: Write `GiftItem.java`**

```java
package com.example.orders;

public class GiftItem extends Item {

    public GiftItem(String name, int quantity) {
        super(name, 0, quantity);
    }

    @Override
    public long price() {
        return 0;
    }
}
```

- [ ] **Step 4: Generate its content.** In `extract.mjs`, keep `SCENARIO_CLASSES` as it is and let `extractSources` and `extractBytecode` take a class list. Write one more file, `gift-item.json`: `{ "sources": SourceFile[], "bytecode": MethodBytecode[] }` for `['GiftItem']`. Run `node content-src/scripts/extract.mjs`. Restore `jit-order.json` with `git checkout --`, because it changes on every run. Expected: `git status` shows only `gift-item.json` as new under `generated/`. If another JSON changed, stop and report it; do not commit the change.

- [ ] **Step 5: Wire it.** Add `ordersWithGift` and `scenarioFor`. `App.svelte` derives the scenario from `scenarioFor(config.scenario, config.params.itemTypes)`. The test helper `jvContext` does the same, reactively (`get scenario()`). Update the table in `content-src/README.md`: the new class, and `gift-item.json` with its origin.

- [ ] **Step 6: Verify and commit.** `npx vitest run --maxWorkers=3`, `npm run check`. Expected: all pass. Commit: `feat: GiftItem, the third item type, in its own scenario variant`

---

### Task 3: Engine: bets, deopts and costs

**Files:**
- Create: `src/engine/bets.ts`, `tests/unit/bets.test.ts`
- Modify: `src/engine/types.ts`, `src/engine/constants.ts`, `src/engine/jit.ts`, `src/engine/throughput.ts`, `src/scenarios/orders/scenario.ts`, `tests/unit/threadsCompat.test.ts` (strip `reason` too; hashes untouched)

**Interfaces:**
- Consumes: `Params.itemTypes`, `Params.inlining` (Task 1)
- Produces, in `types.ts` (`HotMethod.polymorphicAfterMs` is removed):

```ts
/** What C2 does with a method, for the engine zoom and the deopt rules. */
export interface C2Facts {
  bytes: number;                                   // bytecode size of the method
  calls: string[];                                 // calls always inlined in tier 4, in source order
  receivers: { className: string; fromMs: number }[]; // types reaching the virtual call, by arrival (run ms)
  virtualCall: string;                             // hot method id of that call
  object: { name: string; bytes: number };         // allocation removed by escape analysis
}
// HotMethod gains: c2?: C2Facts
```

- Produces, in `bets.ts`:

```ts
export type DeoptReason = 'class_check' | 'bimorphic_or_optimized_type_check';
/** Whether this configuration ever runs C2. */
export function reachesC2(p: Pick<Params, 'tieredCompilation' | 'tieredStopAtLevel'>): boolean;
/** Receiver types that have arrived by run ms t, among the first `itemTypes`. */
export function typesSeen(c2: C2Facts, p: Pick<Params, 'itemTypes'>, t: number): number;
/** Why C2 code compiled knowing `known` types fails when `seen` have arrived; null when it holds. */
export function brokenBet(known: number, seen: number, p: Pick<Params, 'inlining'>): DeoptReason | null;
/** Factor on COST_US for one call of `id` at `tier`, with `seen` types arrived. */
export function costFactor(id: string, tier: Tier, facts: { id: string; c2: C2Facts } | null, seen: number, p: Params): number;
```

- Produces, elsewhere:
  - `THIRD_TYPE_FACTOR = 2.72` and `NO_INLINE_C2_FACTOR = 2.4` in `constants.ts`, commented as illustrative with their origin (spec §7.1 and §7.4)
  - `capacityRps(methods, calls, cpus, factorOf?: (m: MethodState) => number)`, factor 1 when omitted
  - `jit.deopt` data: `{ method, tier: 0, reason }`

- [ ] **Step 1: Write the failing unit tests of the pure rules** (`bets.test.ts`)

```ts
it('brokenBet: one reason per arriving type (rules 2 and 3)', () => {
  const on = { inlining: true }, off = { inlining: false };
  expect(brokenBet(1, 1, on)).toBeNull();
  expect(brokenBet(1, 2, on)).toBe('class_check');
  expect(brokenBet(1, 2, off)).toBe('class_check');
  expect(brokenBet(2, 3, on)).toBe('bimorphic_or_optimized_type_check');
  expect(brokenBet(2, 3, off)).toBeNull();
  expect(brokenBet(3, 3, on)).toBeNull();
});
it('cost per call: C2 inlined < C2 without inlining < C1 < interpreter (rule 8)', () => {
  const c2Off = COST_US[4] * NO_INLINE_C2_FACTOR;
  expect(COST_US[4]).toBeLessThan(c2Off);
  expect(c2Off).toBeLessThan(COST_US[1]);
  expect(COST_US[3]).toBeLessThan(COST_US[0]);
});
```

- [ ] **Step 2: Write the failing engine tests** (`bets.test.ts`, over `simulate(SCENARIOS.orders, { ...DEFAULT_PARAMS, ...p })`; cache the timelines by params). `deopts(lane, p)` returns the `[t, reason]` pairs of `PriceCalculator.total`. `cost(lane, p)` is `cpuUs` of the last sample, after asserting `total` is in tier 4 there.

```ts
const JVM = ['traditional', 'traditional-aot', 'quarkus-jvm'] as const;
it.each(JVM)('%s: 0, 1 and 2 deopts with 1, 2 and 3 types (rules 2 and 3)', (lane) => {
  const first = [40000, 'class_check'], second = [80000, 'bimorphic_or_optimized_type_check'];
  expect(deopts(lane, { itemTypes: 1 })).toEqual([]);
  expect(deopts(lane, {})).toEqual([first]);
  expect(deopts(lane, { itemTypes: 3 })).toEqual([first, second]);
  expect(deopts(lane, { itemTypes: 3, inlining: false })).toEqual([first]);
  expect(deopts(lane, { itemTypes: 3, tieredStopAtLevel: 1 })).toEqual([]);
});
it('C2 code finished after a type arrived already knows it (rule 4, Review Focus 2 and 3)', () => {
  expect(deopts('quarkus-jvm', { load: 100 })).toEqual([]);
  expect(deopts('quarkus-jvm', { load: 100, itemTypes: 3 })).toEqual([[80000, 'bimorphic_or_optimized_type_check']]);
  expect(deopts('traditional', { beans: 2000 })).toEqual([]);
});
it('with 1 CPU the third type arrives before the recompile: one deopt (Review Focus 1)', () => {
  expect(deopts('quarkus-jvm', { cores: 1, itemTypes: 3 })).toEqual([[40000, 'class_check']]);
});
it.each(JVM)('%s: warm cost per request (rules 5 to 8)', (lane) => {
  expect(cost(lane, {})).toBeCloseTo(67, 6);
  expect(cost(lane, { itemTypes: 1 })).toBeCloseTo(67, 6);
  expect(cost(lane, { itemTypes: 3 })).toBeCloseTo(77.32, 6);
  for (const itemTypes of [1, 2, 3] as const) expect(cost(lane, { itemTypes, inlining: false })).toBeCloseTo(160.8, 6);
});
```

  Add these, by name:
  - `'the cost never rises when C2 finishes recompiling total with 3 types (rule 6)'`: default lanes with `itemTypes: 3`; among samples after 80,000 ms, `cpuUs` never increases from one sample to the next once `total` left tier 0.
  - `'with 3 types the default throughput ends 10% to 16% lower (rule 6)'`: mean `rps` over 100,000 to 120,000 ms, against 2 types, on each JVM lane.
  - `'native is identical whatever the types and inlining (rule 9)'`: `toEqual` on the samples.
  - `'stopAt=1 ignores both settings (Review Focus 4)'`: samples of `{ tieredStopAtLevel: 1, itemTypes: 3, inlining: false }` equal those of `{ tieredStopAtLevel: 1 }`.
  - `'inlining events match the settings (rule 11)'`: with `inlining: false`, no `jit.inline` and no `escapeAnalysis` in any event. With 3 types, the tier-4 compile of `total` after 80,000 ms has `escapeAnalysis: true` and no `jit.inline` at its `t`.
  - `'is deterministic (rule 12)'`: two `simulate` calls with `itemTypes: 3` are `toEqual`.
  - `'the facts match the real bytecode'`: `c2.bytes` equals the last instruction offset + 1 of `PriceCalculator.total` in `orders.bytecode` (48; `lreturn` is one byte).

- [ ] **Step 3: Run them.** `npx vitest run tests/unit/bets.test.ts`. Expected: FAIL, `bets.ts` does not exist.

- [ ] **Step 4: Implement.**
  - Scenario facts of `total`: `bytes: 48`, `calls: ['Order.items', 'ArrayList.iterator', 'Itr.hasNext', 'Itr.next']`, `virtualCall: 'Item.price'`, `receivers`: `Item` 0, `DiscountedItem` 40000, `GiftItem` 80000, `object: { name: 'ArrayList$Itr', bytes: 32 }`. They stay on the shared `hotMethods`, so both scenario variants have them.
  - `SimMethod.deopted` becomes `known: number`, set to `typesSeen` at the compile's exact finish time when a method with `c2` reaches tier 4. Step 2 of the loop deopts when `brokenBet(known, typesSeen(t))` is not null.
  - `costFactor`, in this order:
    1. `!reachesC2(p)`: 1.
    2. `!p.inlining`: `NO_INLINE_C2_FACTOR` in tier 4, 1 elsewhere, for every method.
    3. Fewer than 3 types seen: 1.
    4. Otherwise: `THIRD_TYPE_FACTOR` for `virtualCall` in any tier and for the method itself in tier 4; 1 for the rest.
  - A comment on it states the simplification of spec §7.1.

- [ ] **Step 5: Verify.** `npx vitest run --maxWorkers=3`, `npm run check`. Expected: all pass, and both compat files with their hashes unchanged.

- [ ] **Step 6: Commit.** `feat: item types and inlining change the deopts and the cost per request`

---

### Task 4: The C2 panel in the engine zoom

**Files:**
- Create: `src/ui/map/c2View.ts`, `src/ui/map/blocks/C2Panel.svelte`, `tests/unit/c2View.test.ts`
- Modify: `src/ui/map/blocks/EngineBlock.svelte`, `src/ui/map/MovedToBuild.svelte`, `src/ui/panels/ExplanationPanel.svelte`, `src/scenarios/orders/scenario.ts` (captions), `src/i18n/strings.ts`
- Test: `tests/unit/zooms.test.ts`

**Interfaces:**
- Consumes: `C2Facts`, `typesSeen`, `reachesC2`, `DeoptReason` (Task 3)
- Produces:

```ts
export interface SeenType {
  className: string;
  t: number;            // run ms it reached the app: max(fromMs, readyMs)
  /** first: the initial type; deopt: broke a bet; beforeC2: no C2 code to break; noBet: C2 code without inlining did not depend on it. */
  outcome: 'first' | 'deopt' | 'beforeC2' | 'noBet';
  reason: DeoptReason | null;
}
export interface C2View {
  /** noC2: C2 never runs; waiting: tier 4 not reached yet; deopted: back from tier 4; compiled: in tier 4. */
  status: 'noC2' | 'waiting' | 'deopted' | 'compiled';
  known: number;        // types the current C2 code knows; 0 unless compiled
  inlined: boolean;     // compiled with inlining on
  eliminated: boolean;  // the loop object is not allocated: status compiled and inlining on (rule 10)
  seen: SeenType[];     // empty before the lane is ready
}
export function c2View(lane: LaneTimeline, hot: HotMethod & { c2: C2Facts }, p: Params, runMs: number): C2View;
/** MB/s the loop object costs when it is allocated once per request. */
export function objectMbPerS(bytes: number, servedRps: number): number;   // bytes × rps / 2^20
```

- [ ] **Step 1: Write the failing `c2View` tests.** Timelines come from `simulate(SCENARIOS.orders, …)`, on `quarkus-jvm` unless noted.

| Test | Params | runMs | Expected |
|---|---|---|---|
| before C2 | default | readyMs + 100 | `waiting`, one seen type, `first` |
| compiled, 1 type | default | 39000 | `compiled`, known 1, eliminated |
| just deopted | default | 40100 | `deopted`, second type `deopt` / `class_check`, not eliminated |
| recompiled | default | 60000 | `compiled`, known 2, eliminated |
| 3 types | types 3 | 110000 | `compiled`, known 3, eliminated, third type `bimorphic_or_optimized_type_check` |
| no inlining | types 3, inline off | 110000 | `compiled`, not inlined, not eliminated, third type `noBet` |
| 1 CPU (Focus 1) | types 3, cores 1 | 110000 | third type `beforeC2` |
| late start (Focus 3) | beans 2000, traditional | 50000 | `waiting`, `seen` empty |
| late start, ready | beans 2000, traditional | readyMs + 100 | second type `beforeC2`, `t` = readyMs |
| C1 only (Focus 4) | types 3, stopAt 1 | 110000 | `noC2`, not eliminated |

  Also `objectMbPerS(32, 1000)` is close to 0.0305.

- [ ] **Step 2: Write the failing component tests** (`zooms.test.ts`; EN, as in that file; the panel's test id is `c2-panel`). Replace the two tests that read `inlined Item.price`, `escape analysis` and `call site became polymorphic` from the counters row.

  - Compiled with 2 types: the panel contains `total()`, `48 bytes`, each of the four calls and both `Item.price()` and `DiscountedItem.price()` with `inlined`; `ArrayList$Itr`, `eliminated`; `class_check` and `40.0 s`.
  - 3 types: contains `virtual call: 3 types, C2 profiles 2`, does not contain `GiftItem.price()`, still contains `eliminated`.
  - No inlining: contains `allocated: 32 bytes per call` and `MB/s`, and no `inlined` tag.
  - Just after the deopt: contains `back in the interpreter`, has no `c2-tree` test id.
  - `stopAt=1`: contains `C2 does not run`.
  - 1 CPU, 3 types: contains `arrived before C2 recompiled`.
  - The counters row has no `.badge`, and after a deopt it shows the reason's sentence, not `polymorphic`.
  - Native engine zoom: contains `no bets at run time`.
  - The explanation panel shows a different caption for each deopt reason.

- [ ] **Step 3: Run both files.** Expected: FAIL.

- [ ] **Step 4: Implement `c2View`.** The current code's knowledge is `typesSeen` at the `t` of the last tier-4 `jit.compiled` of the method not followed by a `jit.deopt`. A type's outcome is `deopt` when a deopt of the method falls in the step where the type arrives, `noBet` when tier-4 code was live then, else `beforeC2`.

- [ ] **Step 5: Implement `C2Panel.svelte`** with props `lane` and `hot`, and render it in the zoom as a full-width box after the three existing ones, for each hot method with `c2`. Layout as in spec §5.2: tree on the left, object and types on the right, one column at ≤ 720 px. The tree is a nested `<ul data-testid="c2-tree">`, not ASCII art. Remove the badges and their strings (`zoom.jit.inlined`, `zoom.jit.escape`, `zoom.jit.deopt`). Texts:

| Key | PT | EN |
|---|---|---|
| `zoom.c2.title` | O que o C2 fez com | What C2 did with |
| `zoom.c2.tree` | Árvore de inlining (C2) | Inlining tree (C2) |
| `zoom.c2.inlined` | embutido | inlined |
| `zoom.c2.call` | chamada | call |
| `zoom.c2.virtual` | chamada virtual: 3 tipos, o C2 guarda perfil de 2 | virtual call: 3 types, C2 profiles 2 |
| `zoom.c2.waiting` | total() ainda não chegou ao tier 4. A árvore aparece quando o C2 compilar. | total() has not reached tier 4 yet. The tree appears once C2 compiles it. |
| `zoom.c2.deopted` | total() voltou ao interpretador e espera o C2 compilar de novo. | total() is back in the interpreter, waiting for C2 to compile it again. |
| `zoom.c2.noC2` | O C2 não roda com esta configuração (só o C1). | C2 does not run with this setting (C1 only). |
| `zoom.c2.object` | Objeto do for-each | The for-each object |
| `zoom.c2.eliminated` | eliminado: virou variáveis, 0 bytes por chamada | eliminated: turned into variables, 0 bytes per call |
| `zoom.c2.allocated` | alocado: {n} bytes por chamada, ≈ {x} MB/s | allocated: {n} bytes per call, ≈ {x} MB/s |
| `zoom.c2.allocatedNote` | pouco perto dos 20 KB por requisição do modelo | little next to the model's 20 KB per request |
| `zoom.c2.types` | Tipos vistos e apostas desfeitas (deopts) | Types seen and bets undone (deopts) |
| `zoom.c2.class_check` | chegou um tipo que o código não esperava | a type the code did not expect arrived |
| `zoom.c2.bimorphic_or_optimized_type_check` | chegou um 3º tipo, e o código só tratava 2 | a 3rd type arrived, and the code handled only 2 |
| `zoom.c2.beforeC2.2` | o 2º tipo chegou antes de o C2 compilar: não havia aposta para desfazer | the 2nd type arrived before C2 compiled: there was no bet to undo |
| `zoom.c2.beforeC2.3` | o 3º tipo chegou antes de o C2 recompilar: não havia aposta para desfazer | the 3rd type arrived before C2 recompiled: there was no bet to undo |
| `zoom.c2.noBet` | sem inlining, o código não dependia de quantos tipos existem | without inlining, the code did not depend on how many types there are |
| `zoom.c2.callers` | Quem embutiu total() também é descartado. Aqui mostramos só total(). A duração da recuperação é ilustrativa. | Methods that inlined total() are discarded too. Only total() is shown here. The recovery time is illustrative. |
| `zoom.c2.tryIt` | Veja no seu programa: | See it in your program: |
| `movedToBuild.engineBets` | Não há apostas em runtime: o build já conhece todas as classes. | There are no bets at run time: the build already knows every class. |

  Notes:
  - `zoom.c2.tryIt` is followed by two `<code>`: `-Xlog:deoptimization=debug` (deopts) and `-XX:+UnlockDiagnosticVMOptions -XX:+PrintInlining` (tree).
  - The deopted text says "interpreter" only while `total` is in tier 0. In a C1 tier, use PT "total() já saiu do interpretador (C1) e espera o C2 compilar de novo." / EN "total() has left the interpreter (C1) and waits for C2 to compile it again.", key `zoom.c2.deoptedC1`.
  - MB/s uses the served rate, `min(load, rps)`, with two decimals; below 0.01 show `< 0.01`.
  - `zoom.c2.allocated` also applies before tier 4 and with C1 only, once the lane is ready.

- [ ] **Step 6: Captions per reason.** `ExplanationPanel` looks up `sourceCaptions` by `data.source`, then by `data.reason`. Add to `sourceCaptions`:
  - `class_check`: PT "O C2 tinha apostado que todos os itens eram do tipo Item. Chegou um DiscountedItem, a aposta caiu e o método volta ao interpretador até ser recompilado. É o funcionamento normal do C2." EN "C2 had bet that every item was an Item. A DiscountedItem arrived, the bet failed, and the method falls back to the interpreter until it is recompiled. This is how C2 normally works."
  - `bimorphic_or_optimized_type_check`: PT "O código do C2 tratava dois tipos de item. Chegou um terceiro, e o método volta ao interpretador. Na próxima compilação, o C2 deixa price() como chamada virtual." EN "The C2 code handled two item types. A third one arrived, and the method falls back to the interpreter. In the next compilation C2 leaves price() as a virtual call."

- [ ] **Step 7: Verify and commit.** `npx vitest run --maxWorkers=3`, `npm run check`. Expected: all pass, 0 warnings. Commit: `feat: the engine zoom shows the inlining tree, the removed object and why each deopt happened`

---

### Task 5: Settings, chart text, docs and e2e

**Files:**
- Modify: `src/ui/panels/SettingsPanel.svelte`, `src/ui/compare/ThroughputChart.svelte`, `src/i18n/strings.ts`, `README.md`
- Test: `tests/unit/shell.test.ts`, `tests/unit/compare.test.ts`, `tests/e2e/embed.spec.ts`

**Interfaces:**
- Consumes: `Params.itemTypes`, `Params.inlining` (Task 1); `reachesC2` (Task 3); test ids `c2-panel`, `c2-tree` (Task 4)
- Produces: `data-testid="jit-text"` in the chart

- [ ] **Step 1: Write the failing component tests**
  - Settings: the select "Item types in the orders" sets `config.params.itemTypes` to the number 3; unchecking "Inlining" sets `inlining` to `false`; both appear in PT too.
  - Chart, EN: `types=3` shows a text containing `about 2.7×` and `a small part of each request`. `inline=0` shows `loses most of its gain`; with both set, only the inlining text shows.
  - Chart, no `jit-text`: defaults, `types=1`, `types=3&stopAt=1`, and only the native lane drawn.

- [ ] **Step 2: Run them.** `npx vitest run tests/unit/shell.test.ts tests/unit/compare.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.** The select goes before the tiered checkbox, the inlining checkbox after `stopAt`. The chart text goes below the plot, in the style of `pool-ceiling-text`. Texts:

| Key | PT | EN |
|---|---|---|
| `settings.types` | Tipos de item no pedido | Item types in the orders |
| `settings.types.1` | 1: só Item | 1: Item only |
| `settings.types.2` | 2: + DiscountedItem | 2: + DiscountedItem |
| `settings.types.3` | 3: + GiftItem | 3: + GiftItem |
| `settings.inlining` | Inlining (Inline) | Inlining (Inline) |
| `compare.jit.types3` | Com 3 tipos de item, o laço de preços fica cerca de 2,7× mais caro, mas é só uma parte pequena de cada requisição. Valores ilustrativos. | With 3 item types the price loop costs about 2.7× more, but it is only a small part of each request. Illustrative numbers. |
| `compare.jit.noInline` | Sem inlining, o código do C2 perde a maior parte do ganho. Valores ilustrativos. | Without inlining, C2 code loses most of its gain. Illustrative numbers. |

- [ ] **Step 4: README.** Two rows in the parameter table, after `stopAt`: `types` (`1`, `2`, `3`; default `2`; "Tipos de item nos pedidos: o 2º chega aos 40 s de execução e o 3º aos 80 s") and `inline` (`0`; default ligado; "`0` = `-XX:-Inline`").

- [ ] **Step 5: Write the e2e tests,** in the style of the threads ones, all with no console errors:
  - `/embed.html?mode=map&zoom=jit&lane=traditional&types=3&t=36&lang=en`: `c2-tree` is visible and contains `virtual call`; `c2-panel` contains `bimorphic_or_optimized_type_check`.
  - `/embed.html?types=3&lang=en` and `/embed.html?inline=0&lang=en`: `jit-text` shows its text.
  - At 360 px, the first URL is no wider than the same URL with `zoom=cpu` (use `settledScrollWidth`; let it take the block's test id).

- [ ] **Step 6: Verify everything.** `npx vitest run --maxWorkers=3`, `npm run check`, `npm run build`, then `npm run test:e2e`. Expected: all pass, 0 errors and 0 warnings.

- [ ] **Step 7: Commit.** `feat: settings and chart text for item types and inlining; docs and e2e`

---

## Final checks

- Look at the app in the browser at desktop width and at 375 px, in PT and EN, with no console errors: the engine zoom at `types=1`, `2` and `3`, at `inline=0` and at `stopAt=1`; the comparison at `types=3` and `inline=0`.
- With reduced motion, the panel shows the same information without animation.
