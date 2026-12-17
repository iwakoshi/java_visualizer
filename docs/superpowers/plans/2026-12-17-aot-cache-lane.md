# Pista "Tradicional + AOT cache" — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Adicionar ao visualizador uma quarta pista, "Framework tradicional + AOT cache" (Projeto Leyden, JDK 25), com treino no build, classes vindas do cache no start, perfis que antecipam o C2 e um ajuste de cache rejeitado.

**Architecture:** O motor determinístico (`simulate` → `buildLane` + `runJit`) ganha um `LaneId` novo, um parâmetro `aotCache` e um caminho "com perfil" no JIT (nível 2 em vez de 3, C2 com 60% das chamadas). A lista de pistas passa a ter uma fonte única (`src/engine/lanes.ts`). A UI (Comparação, Mapa, Flags, Ajustes, embed) lê essa fonte e os eventos novos.

**Tech Stack:** Svelte 5 (runes), TypeScript 5, Vite 8, vitest, Playwright (Chromium).

**Spec:** `docs/superpowers/specs/2026-12-17-aot-cache-lane-design.md` (complementa `docs/superpowers/specs/2026-12-08-java-visualizer-design.md`).

## Global Constraints

- Só comportamento do **JDK 25**. JEP 544 (código compilado no cache) e JEP 516 só podem aparecer em texto, como "ainda não no JDK 25".
- `LaneId` novo: `'traditional-aot'`. Ordem quando visível: `traditional`, `traditional-aot`, `quarkus-jvm`, `native`.
- **Visível só quando pedida:** sem `lanes=`, o modo Comparação mostra `traditional`, `quarkus-jvm`, `native`, como na v1.
- Nome da pista: PT `Framework tradicional + AOT cache`, EN `Traditional framework + AOT cache`.
- Comandos exibidos: build `java -XX:AOTCacheOutput=app.aot -cp app.jar …`, execução `java -XX:AOTCache=app.aot -cp app.jar …`.
- Aviso do cache rejeitado, texto exato da JVM: `[warning][aot] Unable to use AOT cache.`; motivo exibido: GC diferente do treino (`-XX:+UseZGC` na execução).
- Todo texto novo em PT e EN (`{ pt, en }`); código, flags e saídas da JVM não são traduzidos.
- Números são ilustrativos; nenhum texto novo os apresenta como benchmark.
- A pista não nomeia framework (é a tradicional genérica com uma flag de JVM a mais).
- Fontes: JEP 483 `https://openjdk.org/jeps/483`, JEP 514 `https://openjdk.org/jeps/514`, JEP 515 `https://openjdk.org/jeps/515`, página do comando `java` do JDK 25 (constante `JAVA_CMD` do cenário).
- Comandos de verificação do projeto: `npm test`, `npm run check`, `npm run build`, `npm run test:e2e`.

## Review Focus

1. **Recarregar uma URL com as quatro pistas ligadas.** Hoje `toQuery` omite `lanes` quando todas as pistas estão ligadas; com o padrão de três, isso faria a pista nova sumir ao recarregar. Esperado: `lanes=` só é omitido quando a seleção é exatamente o padrão de três. (Teste na Task 1.)
2. **`aotCache=rejected` com outra pista no Mapa.** Esperado: o valor sobrevive a `parseConfig` → `toQuery` mesmo com `lane=traditional`, e as outras pistas não mudam em nada. (Testes nas Tasks 1 e 2.)
3. **`TieredStopAtLevel=1` ou `-TieredCompilation` na pista nova.** Esperado: o perfil não muda o JIT; a execução é igual à da tradicional, sem nível 2. (Teste na Task 3.)
4. **Deopt na pista nova.** Esperado: depois do deopt, o método volta ao interpretador e recompila pelo caminho sem perfil (nível 3), porque o perfil do treino deixou de valer. (Teste na Task 3.)
5. **Escala do build com a pista nova escondida.** O treino alonga o build; com a pista fora da seleção, as barras de build das outras não podem encolher. Esperado: `withBuildScale(tl, DEFAULT_LANES).maxBuildMs` igual ao maior build das três pistas da v1. (Teste na Task 2.)

---

### Task 1: Fonte única de pistas, `LaneId` novo e parâmetros de URL

**Files:**
- Create: `src/engine/lanes.ts`
- Modify: `src/engine/types.ts`, `src/engine/simulate.ts`, `src/engine/jit.ts` (só o tipo `JitLane`), `src/embed/params.ts`, `src/ui/panels/SettingsPanel.svelte`, `src/ui/map/LaneSelector.svelte`, `src/ui/compare/CompareView.svelte`, `src/ui/compare/ThroughputChart.svelte`, `src/i18n/strings.ts`, `README.md`
- Test: `tests/unit/params.test.ts`, `tests/unit/simulate.test.ts`; atualizar o `base: Params` de `tests/unit/{flags,startup,jit,simulate}.test.ts`

**Interfaces:**
- Produces:
  - `type LaneId = 'traditional' | 'traditional-aot' | 'quarkus-jvm' | 'native'`
  - `Params.aotCache: 'accepted' | 'rejected'` (obrigatório; padrão `'accepted'` em `DEFAULT_PARAMS`)
  - `src/engine/lanes.ts`: `export const ALL_LANES: readonly LaneId[]` (ordem dos Global Constraints), `export const DEFAULT_LANES: readonly LaneId[]` (`traditional`, `quarkus-jvm`, `native`), `export const JIT_LANES` (`traditional`, `traditional-aot`, `quarkus-jvm`), `export type JitLane = (typeof JIT_LANES)[number]`
  - Chave de URL `aotCache`: `rejected` → `'rejected'`; qualquer outro valor → `'accepted'`. Serializada só quando `'rejected'`. Entra em `CONFIG_KEYS`.
  - `LANE_COLORS['traditional-aot'] = '#38bdf8'`, traço `'6 2 1 2'`, largura 2.
  - i18n: `lane.traditional-aot` com os nomes dos Global Constraints.

Nesta task a pista nova ainda simula exatamente como a tradicional (`buildLane` e `runJit` tratam `'traditional-aot'` como `'traditional'`); as Tasks 2 e 3 mudam isso.

- [ ] **Step 1: Escrever os testes que falham**

Em `tests/unit/params.test.ts`:

```ts
it('defaults to the three v1 lanes when lanes= is absent', () => {
  expect(parseConfig(new URLSearchParams(''), ['orders']).lanes).toEqual(['traditional', 'quarkus-jvm', 'native']);
});
it('accepts traditional-aot in lanes= and lane=, in canonical order', () => {
  const c = parseConfig(new URLSearchParams('lanes=native,traditional-aot&lane=traditional-aot'), ['orders']);
  expect(c.lanes).toEqual(['traditional-aot', 'native']);
  expect(c.lane).toBe('traditional-aot');
});
it('round-trips all four lanes (omits lanes= only for the default three)', () => {
  const all = parseConfig(new URLSearchParams('lanes=traditional,traditional-aot,quarkus-jvm,native'), ['orders']);
  expect(parseConfig(new URLSearchParams(toQuery(all)), ['orders']).lanes).toHaveLength(4);
  const def = parseConfig(new URLSearchParams(''), ['orders']);
  expect(toQuery(def)).not.toContain('lanes=');
});
it('parses and serializes aotCache, keeping it whatever the map lane', () => {
  const c = parseConfig(new URLSearchParams('aotCache=rejected&lane=traditional'), ['orders']);
  expect(c.params.aotCache).toBe('rejected');
  expect(toQuery(c)).toContain('aotCache=rejected');
  expect(parseConfig(new URLSearchParams('aotCache=bogus'), ['orders']).params.aotCache).toBe('accepted');
  expect(toQuery(parseConfig(new URLSearchParams(''), ['orders']))).not.toContain('aotCache');
});
it('maps the aotcache attribute to the aotCache key', () => {
  expect(queryFromAttributes([{ name: 'aotcache', value: 'rejected' }]).get('aotCache')).toBe('rejected');
});
```

Em `tests/unit/simulate.test.ts`:

```ts
it('simulates every lane in ALL_LANES, in order', () => {
  expect(simulate(SCENARIOS.orders, base).lanes.map((l) => l.lane)).toEqual([...ALL_LANES]);
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx vitest run tests/unit/params.test.ts tests/unit/simulate.test.ts`
Expected: FAIL (`traditional-aot` desconhecida, `aotCache` indefinido, `ALL_LANES` não existe).

- [ ] **Step 3: Implementar**

Criar `src/engine/lanes.ts` e trocar por ele as listas locais de `simulate.ts`, `jit.ts`, `params.ts`, `SettingsPanel.svelte`, `LaneSelector.svelte`, `CompareView.svelte`. Em `ThroughputChart.svelte`: cor e traço acima, `DRAW_ORDER = ['native', 'quarkus-jvm', 'traditional-aot', 'traditional']`. Em `CompareView.svelte`, a amostra da pista nova usa um traço-ponto próprio (classe nova ao lado de `dashed`/`dotted`). Em `params.ts`, `toQuery` omite `lanes` só quando a seleção é igual a `DEFAULT_LANES`. Acrescentar `aotCache: 'accepted'` aos `base: Params` dos testes. Atualizar a tabela de parâmetros do `README.md` (`lanes`, `lane` e a linha nova `aotCache`).

- [ ] **Step 4: Rodar tudo**

Run: `npm test && npm run check`
Expected: todos os testes passam; svelte-check com 0 erros.

- [ ] **Step 5: Commit**

```bash
git add src tests README.md
git commit -m "feat: add the traditional-aot lane id and the aotCache URL param"
```

---

### Task 2: Build e start da pista nova

**Files:**
- Modify: `src/engine/types.ts`, `src/engine/constants.ts`, `src/engine/startup.ts`, `src/scenarios/orders/scenario.ts`, `src/i18n/strings.ts`
- Test: `tests/unit/startup.test.ts`, `tests/unit/simulate.test.ts`, `tests/unit/scenario.test.ts` (se ele verifica legendas e fontes por evento)

**Interfaces:**
- Consumes: `LaneId`, `Params.aotCache`, `DEFAULT_LANES` (Task 1).
- Produces:
  - `EventKind` novos: `'aot.train'`, `'aot.create'` (segmentos de build) e `'aot.rejected'` (evento pontual no início da execução, só com o cache rejeitado, `data: { reason: 'gc' }`).
  - `BlockId` novo: `'aot-cache'` (bloco dos segmentos de treino e criação).
  - Evento `cl.load` da pista nova com o cache aceito: `data.source = 'aot-cache'`; todas as classes dentro do segmento `jvm.boot`.
  - Constantes: `AOT_TRAIN_BASE_MS = 10000`, `AOT_TRAIN_PER_BEAN_MS = 40`, `AOT_CREATE_BASE_MS = 1500`, `AOT_CREATE_PER_BEAN_MS = 5`, `AOT_CLASS_WORK_FACTOR = 0.45` (comentário: medido no JDK 25 local, o trabalho do `main` caiu de ~290 para ~130 ms).

Modelo: build = passos da tradicional + `aot.train` + `aot.create`, nos dois estados do cache. Execução com o cache aceito: `jvm.boot` igual; `cl.scan` e `reflection` multiplicados por `AOT_CLASS_WORK_FACTOR`; `di.wire` igual. Execução com o cache rejeitado: igual à tradicional, mais o evento `aot.rejected` em `t = 0`.

- [ ] **Step 1: Escrever os testes que falham** (em `startup.test.ts`, com `BEANS = [1, 50, 500, 2000]`)

```ts
it('orders buildEndMs: traditional < traditional-aot < native, at every beans value', () => {
  for (const beans of BEANS) {
    expect(lane('traditional', { beans }).buildEndMs).toBeLessThan(lane('traditional-aot', { beans }).buildEndMs);
    expect(lane('traditional-aot', { beans }).buildEndMs).toBeLessThan(lane('native', { beans }).buildEndMs);
  }
});
it('orders readyMs with the cache accepted: quarkus-jvm < traditional-aot < traditional', () => {
  for (const beans of BEANS) {
    expect(lane('quarkus-jvm', { beans }).readyMs).toBeLessThan(lane('traditional-aot', { beans }).readyMs);
    expect(lane('traditional-aot', { beans }).readyMs).toBeLessThan(lane('traditional', { beans }).readyMs);
  }
});
it('keeps di.wire and jvm.boot unchanged and shrinks scan and reflection', () => {
  const dur = (l: LaneId, k: string) => { const x = lane(l).runSegments.find((s) => s.kind === k)!; return x.end - x.start; };
  expect(dur('traditional-aot', 'di.wire')).toBeCloseTo(dur('traditional', 'di.wire'));
  expect(dur('traditional-aot', 'jvm.boot')).toBeCloseTo(dur('traditional', 'jvm.boot'));
  expect(dur('traditional-aot', 'cl.scan')).toBeLessThan(dur('traditional', 'cl.scan'));
  expect(dur('traditional-aot', 'reflection')).toBeLessThan(dur('traditional', 'reflection'));
});
it('loads every class from the cache inside jvm.boot', () => {
  const r = lane('traditional-aot');
  const boot = r.runSegments.find((s) => s.kind === 'jvm.boot')!;
  const loads = r.events.filter((e) => e.kind === 'cl.load');
  expect(loads).toHaveLength(s.classes.length);
  for (const e of loads) { expect(e.data.source).toBe('aot-cache'); expect(e.t).toBeLessThanOrEqual(boot.end); }
});
it('with the cache rejected: same build as accepted, same run as traditional, one aot.rejected at t=0', () => {
  const acc = lane('traditional-aot'), rej = lane('traditional-aot', { aotCache: 'rejected' }), tr = lane('traditional');
  expect(rej.buildEndMs).toBe(acc.buildEndMs);
  expect(rej.readyMs).toBe(tr.readyMs);
  expect(rej.events.filter((e) => e.kind === 'aot.rejected').map((e) => e.t)).toEqual([0]);
  expect(rej.events.some((e) => e.kind === 'cl.load' && e.data.source === 'aot-cache')).toBe(false);
});
it('aotCache does not change any other lane', () => {
  for (const l of ['traditional', 'quarkus-jvm', 'native'] as const) {
    expect(lane(l, { aotCache: 'rejected' })).toEqual(lane(l));
  }
});
```

Em `simulate.test.ts` (Review Focus 5):

```ts
it('hiding traditional-aot leaves the build scale of the v1 lanes untouched', () => {
  const tl = simulate(SCENARIOS.orders, base);
  const v1Max = Math.max(...tl.lanes.filter((l) => DEFAULT_LANES.includes(l.lane)).map((l) => l.buildEndMs));
  expect(withBuildScale(tl, [...DEFAULT_LANES]).maxBuildMs).toBe(v1Max);
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx vitest run tests/unit/startup.test.ts tests/unit/simulate.test.ts`
Expected: FAIL nas regras novas.

- [ ] **Step 3: Implementar em `startup.ts`, `constants.ts`, `types.ts`**, mais as legendas PT/EN e fontes dos três eventos novos no cenário: `aot.train` → JEP 514, `aot.create` → JEP 483, `aot.rejected` → `JAVA_CMD`; em `laneRefs['traditional-aot']`: `cl.load` → JEP 483, `jit.compiled` → JEP 515. As legendas dizem o que acontece (a app roda no treino e o JDK grava classes e perfis; o cache é criado; a JVM avisa e segue sem o cache porque o GC difere do treino). Textos `seg.aot.train`, `seg.aot.train.full`, `seg.aot.create`, `seg.aot.create.full` em `strings.ts`, no padrão dos `seg.*` existentes.

- [ ] **Step 4: Rodar tudo**

Run: `npm test && npm run check`
Expected: tudo passa; 0 erros.

- [ ] **Step 5: Commit**

```bash
git add src tests
git commit -m "feat: model the AOT cache training run and cached class loading"
```

---

### Task 3: JIT com perfil do treino (JEP 515)

**Files:**
- Modify: `src/engine/types.ts`, `src/engine/constants.ts`, `src/engine/jit.ts`, `src/engine/simulate.ts`, `src/ui/map/jitView.ts`, `src/i18n/strings.ts`
- Test: `tests/unit/jit.test.ts`, `tests/unit/simulate.test.ts`, teste de `jitView` se já existir (`tests/unit/zooms.test.ts`)

**Interfaces:**
- Consumes: `JitLane` (Task 1), `Params.aotCache`.
- Produces:
  - `type Tier = 0 | 1 | 2 | 3 | 4` (2 = C1 com profiling leve); `COST_US[2] = 3.2`.
  - `AOT_PROFILE_C2_FACTOR = 0.6` e `AOT_PROFILED_TIER4_THRESHOLD = Math.round(AOT_PROFILE_C2_FACTOR * TIER4_INVOCATION_THRESHOLD)` (3000), com comentário citando a medição do spec §3.
  - `MethodState` ganha `profiled: boolean` (true quando o perfil do treino vale para o método); `jitView` mostra o segundo limiar com `AOT_PROFILED_TIER4_THRESHOLD` para métodos `profiled`.
  - i18n `zoom.jit.t2`: PT `tier 2 C1 + profiling leve`, EN `tier 2 C1 + light profiling`.

Regras: um método é `profiled` quando a pista é `traditional-aot`, o cache foi aceito, `tieredCompilation` está ligado e `tieredStopAtLevel === 4`. Método `profiled`: nível 0 → 2 (C1) no mesmo `TIER3_INVOCATION_THRESHOLD`; nível 2 → 4 (C2) quando `invocations - tierBase >= AOT_PROFILED_TIER4_THRESHOLD`. Depois de um deopt, `profiled` vira `false` para aquele método e ele segue o caminho normal (0 → 3 → 4). Fora dessas condições, o JIT é idêntico ao da tradicional. Na pista nativa, `profiled` é sempre `false`.

- [ ] **Step 1: Escrever os testes que falham** (em `jit.test.ts`; `firstTier4(samples, id)` devolve o `t` da primeira amostra em que o método está no nível 4)

```ts
it('profiled methods reach C2 earlier than on the traditional lane, through tier 2', () => {
  const aot = samples('traditional-aot'), tr = samples('traditional');
  expect(firstTier4(aot, 'PriceCalculator.total')).toBeLessThan(firstTier4(tr, 'PriceCalculator.total'));
  expect(aot.some((x) => x.methods.some((m) => m.tier === 2))).toBe(true);
  expect(aot.some((x) => x.methods.some((m) => m.tier === 3 && m.profiled))).toBe(false);
});
it('same peak as traditional (within 2%)', () => {
  expect(Math.abs(peak(samples('traditional-aot')) / peak(samples('traditional')) - 1)).toBeLessThan(0.02);
});
it('rejected cache: JIT samples equal to the traditional lane', () => {
  expect(samples('traditional-aot', { aotCache: 'rejected' })).toEqual(samples('traditional'));
});
it('TieredStopAtLevel=1 or -TieredCompilation: no profile effect, equal to traditional', () => {
  for (const p of [{ tieredStopAtLevel: 1 as const }, { tieredCompilation: false }]) {
    expect(samples('traditional-aot', p)).toEqual(samples('traditional', p));
  }
});
it('after the deopt a method recompiles without the profile (tier 3)', () => {
  const xs = samples('traditional-aot');
  const deoptAt = xs.findIndex((x, i) => i > 0 && xs[i - 1].methods.find((m) => m.id === 'PriceCalculator.total')!.tier === 4
    && x.methods.find((m) => m.id === 'PriceCalculator.total')!.tier === 0);
  expect(deoptAt).toBeGreaterThan(0);
  expect(xs.slice(deoptAt).some((x) => x.methods.find((m) => m.id === 'PriceCalculator.total')!.tier === 3)).toBe(true);
});
```

O `samples()` do arquivo já usa `buildLane` + `runJit`; o `readyMs` da pista nova vem da Task 2. Atualizar os demais testes que constroem `MethodState` à mão para incluir `profiled: false`.

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx vitest run tests/unit/jit.test.ts`
Expected: FAIL nas regras novas.

- [ ] **Step 3: Implementar** em `jit.ts` (`nextCompile` e `complete` tratam o nível 2; `tierBase` também é gravado ao entrar no nível 2), `types.ts`, `constants.ts`, `simulate.ts` (`tierLabel`: 1, 2 e 3 são `c1`), `jitView.ts` (base do segundo limiar também para o nível 2), `runNative` (`profiled: false`).

- [ ] **Step 4: Rodar tudo**

Run: `npm test && npm run check`
Expected: tudo passa, inclusive as regras da v1 (§6.5); 0 erros.

- [ ] **Step 5: Commit**

```bash
git add src tests
git commit -m "feat: JIT uses the training profiles from the AOT cache"
```

---

### Task 4: Modo Comparação mostra a pista nova

**Files:**
- Modify: `src/ui/compare/LaneBar.svelte`, `src/ui/compare/CompareView.svelte` (se faltar algo da Task 1)
- Test: `tests/unit/compare.test.ts`, `tests/e2e/embed.spec.ts`

**Interfaces:**
- Consumes: `EventKind`/`BlockId` novos (Task 2), `LANE_COLORS` (Task 1).
- Produces: `SegKey` e `COLORS` do `LaneBar` com `'aot.train': '#38bdf8'` e `'aot.create': '#7dd3fc'`; clicar num desses segmentos chama `onZoom({ lane, block: 'aot-cache' })`.

- [ ] **Step 1: Escrever os testes que falham**

Em `compare.test.ts` (mesmo estilo dos testes atuais do arquivo): com `lanes = ALL_LANES`, a linha `data-lane="traditional-aot"` existe e tem segmentos `data-kind="aot.train"` e `"aot.create"` na barra de build; sem `lanes=`, não há linha `traditional-aot`; clicar no segmento de treino chama `onZoom` com `{ lane: 'traditional-aot', block: 'aot-cache' }`.

Em `embed.spec.ts`:

```ts
test('the AOT lane appears only when requested', async ({ page }) => {
  await page.goto('/embed.html');
  await expect(page.getByTestId('lane-row')).toHaveCount(3);
  await page.goto('/embed.html?lanes=traditional,traditional-aot,quarkus-jvm,native');
  await expect(page.getByTestId('lane-row')).toHaveCount(4);
  await expect(page.locator('[data-testid="lane-row"][data-lane="traditional-aot"]')).toBeVisible();
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx vitest run tests/unit/compare.test.ts && npm run test:e2e`
Expected: FAIL nos testes novos.

- [ ] **Step 3: Implementar** em `LaneBar.svelte` (tipos, cores, zoom; a legenda curta usa `seg.aot.*` da Task 2).

- [ ] **Step 4: Rodar tudo**

Run: `npm test && npm run check && npm run test:e2e`
Expected: tudo passa.

- [ ] **Step 5: Commit**

```bash
git add src tests
git commit -m "feat: show the AOT cache lane in compare mode"
```

---

### Task 5: Mapa — visão de build do treino, class loading e engine

**Files:**
- Create: `src/ui/map/build/AotCacheView.svelte`
- Modify: `src/ui/map/MapView.svelte`, `src/ui/map/blocks/ClassLoadingBlock.svelte`, `src/ui/map/blocks/EngineBlock.svelte`, `src/i18n/strings.ts`
- Test: `tests/unit/zooms.test.ts`, `tests/unit/map.test.ts`

**Interfaces:**
- Consumes: segmentos `aot.train`/`aot.create`, `cl.load` com `data.source`, `aot.rejected` (Task 2); `MethodState.profiled` (Task 3).
- Produces: `AotCacheView` com prop `{ lane: LaneId }`, no molde de `NativeImageView.svelte` (status de cada passo via `stepStatus`).

O que cada parte mostra:
- **AotCacheView** (`zoom === 'aot-cache'`, tratado como visão de build em `MapView`, como `augmentation` e `native-image`): os dois passos com progresso; os dois comandos dos Global Constraints; quantas classes (`scenario.classes.length`) e quantos perfis de métodos (`methodIds(scenario).length`) o treino grava; uma nota de que o código de máquina não vai para o cache no JDK 25 (o C1 e o C2 ainda compilam em runtime). Em outra pista, a mesma visão com a nota de que esse passo só existe na pista `traditional-aot`.
- **ClassLoadingBlock**, pista `traditional-aot` com o cache aceito: cada classe com o selo `zoom.cl.fromCache` (PT `do cache`, EN `from cache`), carregar e ligar marcados como feitos no boot; inicialização no primeiro uso, como hoje. Com o cache rejeitado: o aviso `[warning][aot] Unable to use AOT cache.` e a nota de que a JVM seguiu sem o cache porque o GC difere do treino.
- **EngineBlock**: método com `profiled` mostra o selo `zoom.jit.profileFromCache` (PT `perfil do treino`, EN `training profile`) e a legenda do nível 2 (`zoom.jit.t2`).

- [ ] **Step 1: Escrever os testes que falham** (no estilo de `zooms.test.ts`): `zoom=aot-cache&lane=traditional-aot` renderiza os dois comandos e os números de classes e perfis; `zoom=classloading&lane=traditional-aot` mostra o selo "do cache" depois do boot; com `aotCache=rejected`, mostra o texto exato do aviso e nenhum selo; `zoom=engine&lane=traditional-aot` mostra o selo de perfil em `PriceCalculator.total`; `zoom=aot-cache&lane=traditional` mostra a nota de "só nessa pista".

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx vitest run tests/unit/zooms.test.ts tests/unit/map.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar**, com todos os textos novos em PT e EN em `strings.ts`.

- [ ] **Step 4: Rodar tudo**

Run: `npm test && npm run check`
Expected: tudo passa; 0 erros.

- [ ] **Step 5: Commit**

```bash
git add src tests
git commit -m "feat: map views for the AOT cache lane"
```

---

### Task 6: Flags e ajuste "AOT cache"

**Files:**
- Modify: `src/flags/rules.ts`, `src/ui/panels/FlagsPanel.svelte`, `src/ui/panels/SettingsPanel.svelte`, `src/i18n/strings.ts`
- Test: `tests/unit/flags.test.ts`, `tests/unit/shell.test.ts` (ou o teste que já cobre o `SettingsPanel`)

**Interfaces:**
- Consumes: `Params.aotCache` (Task 1), `BlockId 'aot-cache'` (Task 2).
- Produces:
  - `FlagValue.area` ganha `'aot'`. `computeFlags` acrescenta `AOTCacheOutput` (valor `app.aot`, regra: usado no build, treina e cria o cache) e `AOTCache` (valor `app.aot`, regra: usado na execução), ambos `source: 'explicit'`.
  - `appliesTo(lane, f)`: flags `aot` só valem em `traditional-aot`; as regras atuais da native continuam.
  - `inFocus('aot-cache', f)`: só `area === 'aot'`; `inFocus('classloading', f)` passa a incluir `aot`.
  - Selo de "não se aplica" com texto por motivo: o atual da native continua; o novo `flag.na.aot.hint` (PT `Só na pista tradicional + AOT cache.`, EN `Only on the traditional + AOT cache lane.`).
  - Na pista `traditional-aot` com o cache rejeitado, o painel mostra o bloco com `-XX:+UseZGC` e o aviso exato da JVM.
  - `SettingsPanel`: um `<select>` "AOT cache" (`settings.aotCache`) com `accepted`/`rejected` (PT `aceito` / `rejeitado (GC diferente do treino)`, EN `accepted` / `rejected (GC differs from training)`), ligado a `p.aotCache`, com a dica de que só afeta a pista nova.

- [ ] **Step 1: Escrever os testes que falham**

```ts
it('lists AOTCacheOutput and AOTCache as aot flags', () => {
  const f = computeFlags(base).filter((x) => x.area === 'aot').map((x) => cliForm(x));
  expect(f).toEqual(['-XX:AOTCacheOutput=app.aot', '-XX:AOTCache=app.aot']);
});
it('aot flags apply only to traditional-aot', () => {
  const aot = computeFlags(base).filter((x) => x.area === 'aot');
  for (const l of ALL_LANES) for (const f of aot) expect(appliesTo(l, f)).toBe(l === 'traditional-aot');
});
```

Mais, no teste de componente: com `lane=traditional-aot&aotCache=rejected`, o painel de flags contém `-XX:+UseZGC` e `[warning][aot] Unable to use AOT cache.`; mudar o `<select>` para `rejected` muda `config.params.aotCache`.

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx vitest run tests/unit/flags.test.ts tests/unit/shell.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar.**

- [ ] **Step 4: Verificação completa**

Run: `npm test && npm run check && npm run build && npm run test:e2e`
Expected: tudo passa; build sem erros.

- [ ] **Step 5: Commit**

```bash
git add src tests
git commit -m "feat: AOT cache flags and the accepted/rejected setting"
```
