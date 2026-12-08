# Java Visualizer v1 (Compilação) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Visualizador didático e embutível da JVM focado em compilação (javac + annotation processors, class loading, JIT C1/C2) com modo comparação Framework tradicional × Quarkus JVM × Quarkus native, publicado no GitHub Pages.

**Architecture:** Motor de simulação puro em TypeScript (`simulate(scenario, params) → Timeline`) e um modelo de flags separado (`computeFlags(params)`). A UI Svelte 5 só desenha o estado derivado de `stateAt(timeline, storyMs)`, dirigido por um relógio de reprodução por instância. Conteúdo do cenário é gerado de um projeto Java/Quarkus real em `content-src/` e commitado como JSON.

**Tech Stack:** Vite 6, Svelte 5 (runes), TypeScript 5 (strict), Vitest + @testing-library/svelte (jsdom), Playwright, SVG. Conteúdo: JDK 25, Maven 3.9, Quarkus 3.x, Node 22 para o script de extração.

**Spec:** `docs/superpowers/specs/2026-12-08-java-visualizer-design.md` (mockups em `docs/superpowers/specs/mockups/`).

## Global Constraints

- Hospedagem estática (GitHub Pages); nenhum backend. `vite.config.ts` usa `base: './'`.
- Funciona em `<iframe>` de terceiros, de 360px até tela cheia. Breakpoint de layout: **900px** (≥ 900 tudo visível; < 900 abas).
- Bundle do `embed.html`: **≤ 150 KB gzip** de JS (verificado na Task 16).
- Todo texto visível vem de `Localized = { pt: string; en: string }`; os dois idiomas obrigatórios. Código Java, bytecode e nomes de flags não são traduzidos.
- Números são ilustrativos; a tela mostra "valores ilustrativos, não benchmark" / "illustrative values, not a benchmark" e "modelo: JDK 25" / "model: JDK 25".
- Pista tradicional nunca nomeia framework: "Framework tradicional (reflection em runtime)" / "Traditional framework (runtime reflection)".
- Motor e modelo de flags: sem DOM, sem `Math.random`, sem `Date.now`. Mesma entrada → mesma saída.
- Nenhum estado de simulação/reprodução em singleton de módulo: tudo por instância (várias embeds na mesma página).
- `prefers-reduced-motion: reduce` → abre pausado e troca transições por cortes.
- Cores por tipo de trabalho (dos mockups): javac `#93c5fd`, AP `#c4b5fd`, augmentation `#f472b6`, native-image `#fb7185`, scan `#fbbf24`, reflection `#fcd34d`, DI `#fde68a`, interpretado `#9ca3af`, C1 `#22d3ee`, C2 `#a78bfa`, aquecido/run `#34d399`, fundo `#0b1120`, painel `#1f2937`.

## Review Focus

1. **Query string inválida no embed** (`zoom=foo`, `t=-5`, `lanes=`, `lang=fr`, `cores=abc`) → cada campo inválido cai no padrão; a página nunca fica em branco. Teste na Task 10.
2. **Ajustes extremos** (`cores=1`, `cores=256`, `containerCpuLimit=0.5`, `beans=1`, `beans=2000`, `load=1`) → sem `NaN`/`Infinity`, curvas finitas e as regras do §6.5 continuam valendo (native cruza JIT). Teste na Task 7.
3. **Scrub para trás, passo no início/fim, velocidade alterada com play ativo** → estado idêntico ao de um `stateAt` direto naquele instante; passo no fim não passa do fim. Testes nas Tasks 8 e 9.
4. **Embed estreito e fora da tela** → em 360px mostra abas sem overflow horizontal; não toca até entrar na viewport; respeita reduced-motion. Teste na Task 16 (Playwright).
5. **Duas instâncias na mesma página** (`<jvm-visualizer>` duas vezes) → pausar uma não pausa a outra. Teste na Task 16.

---

## File Structure

```
package.json, tsconfig.json, svelte.config.js, vite.config.ts, vite.wc.config.ts, playwright.config.ts
index.html                      app em tela cheia
embed.html                      entrada do iframe
src/
  main.ts / embed.ts            montam <App> (embed=false/true)
  wc.ts                         registra <jvm-visualizer> (custom element)
  i18n/
    types.ts                    Lang, Localized
    strings.ts                  UI_STRINGS: Record<UiKey, Localized>
    i18n.ts                     loc(), t(), detectLang()
  engine/
    types.ts                    LaneId, BlockId, Params, Scenario, TimelineEvent, LaneTimeline, Timeline, SimState
    constants.ts                todas as constantes ilustrativas do modelo
    startup.ts                  fases de build e startup por pista
    jit.ts                      contadores, fila de compilação, tiers, deopt
    throughput.ts               capacidade req/s a partir dos tiers
    simulate.ts                 simulate()
    state.ts                    stateAt()
    timescale.ts                storyMs ↔ (phase, simMs)
  flags/
    rules.ts                    computeFlags()
  scenarios/
    index.ts                    SCENARIOS registry
    orders/scenario.ts          dados curados + captions
    orders/generated/*.json     saída do content-src (commitada)
  player/
    clock.svelte.ts             createClock()
  embed/
    params.ts                   parseConfig(), toQuery()
    resize.ts                   startHeightReporter()
  ui/
    App.svelte, Toolbar.svelte, ResponsiveShell.svelte
    panels/SettingsPanel.svelte, FlagsPanel.svelte, ExplanationPanel.svelte, Panel.svelte
    map/MapView.svelte, map/LaneSelector.svelte, map/Breadcrumb.svelte
    map/blocks/{Source,Javac,ClassLoading,Memory,Engine,Cpu}Block.svelte   (miniatura + zoom, prop `zoomed`)
    map/build/{Augmentation,NativeImage}View.svelte
    map/MovedToBuild.svelte
    compare/CompareView.svelte, compare/LaneBar.svelte, compare/ThroughputChart.svelte
    onboarding/Tour.svelte, share/ShareDialog.svelte
content-src/
  pom.xml (multi-módulo), processor/, orders-app/, warmup-driver/
  scripts/extract.mjs           gera src/scenarios/orders/generated/*.json
tests/unit/**.test.ts, tests/e2e/*.spec.ts
.github/workflows/pages.yml
```

---

### Task 1: Scaffold do projeto

**Files:**
- Create: `package.json`, `tsconfig.json`, `svelte.config.js`, `vite.config.ts`, `index.html`, `embed.html`, `src/main.ts`, `src/embed.ts`, `src/ui/App.svelte`, `tests/unit/smoke.test.ts`

**Interfaces:**
- Produces: scripts npm `dev`, `build`, `test` (vitest run), `test:e2e` (playwright), `check` (svelte-check). `App.svelte` com prop `embed: boolean`.

- [ ] **Step 1:** `npm create vite@latest . -- --template svelte-ts`, depois `npm i -D vitest @testing-library/svelte jsdom svelte-check @playwright/test`. `vite.config.ts`: `base: './'`, `build.rollupOptions.input = { index: 'index.html', embed: 'embed.html' }`, `test: { environment: 'jsdom', include: ['tests/unit/**/*.test.ts'] }`.
- [ ] **Step 2: Teste que falha** `tests/unit/smoke.test.ts`: renderiza `App` com `{ embed: false }` e espera `getByTestId('app-root')`.
- [ ] **Step 3:** `npm test` → FAIL (testid ausente).
- [ ] **Step 4:** `App.svelte` com `<div data-testid="app-root">`; `main.ts` monta com `embed:false`, `embed.ts` com `embed:true`.
- [ ] **Step 5:** `npm test && npm run check && npm run build` → PASS, `dist/index.html` e `dist/embed.html` existem.
- [ ] **Step 6:** Commit `chore: scaffold vite + svelte 5 + vitest`.

---

### Task 2: Tipos do domínio e i18n

**Files:**
- Create: `src/i18n/types.ts`, `src/i18n/strings.ts`, `src/i18n/i18n.ts`, `src/engine/types.ts`
- Test: `tests/unit/i18n.test.ts`

**Interfaces:**
- Produces (`src/i18n/types.ts`): `type Lang = 'pt' | 'en'`; `interface Localized { pt: string; en: string }`.
- Produces (`src/i18n/i18n.ts`): `loc(text: Localized, lang: Lang): string`; `t(key: UiKey, lang: Lang): string`; `detectLang(navigatorLanguage: string | undefined): Lang` (começa com `pt` → `'pt'`, senão `'en'`).
- Produces (`src/engine/types.ts`), usados por todas as tasks seguintes:

```ts
export type LaneId = 'traditional' | 'quarkus-jvm' | 'native';
export type BlockId = 'source' | 'javac' | 'classloading' | 'memory' | 'engine' | 'cpu' | 'augmentation' | 'native-image';
export type Phase = 'build' | 'run';
export type Tier = 0 | 1 | 3 | 4;           // 0 interpretado, 1 C1 sem profiling, 3 C1 com profiling, 4 C2
export type NativeTier = 'aot';

export interface Params {
  cores: number;                    // núcleos da máquina, 1..256
  containerCpuLimit: number | null; // ex.: 2 ou 0.5; null = sem container
  beans: number;                    // classes/beans da app, 1..2000
  load: number;                     // req/s oferecidas, 1..100000
  tieredCompilation: boolean;
  tieredStopAtLevel: 1 | 4;
}

export interface SourceFile { path: string; code: string }
export interface BytecodeInstr { offset: number; text: string; line: number }
export interface MethodBytecode { className: string; method: string; instructions: BytecodeInstr[] }
export interface HotMethod {
  id: string; className: string; method: string;
  callsPerRequest: number;
  inlines?: string[];               // ids de HotMethod inlinados quando em tier 4
  escapeAnalysis?: boolean;
  polymorphicAfterMs?: number;      // simMs de run em que o call site vira polimórfico → deopt
}
export interface GeneratedArtifact { name: string; kind: 'di' | 'config' | 'proxy' | 'other'; code: string }
export interface ApRound { round: number; annotations: string[]; generated: SourceFile[] }
export interface Scenario {
  id: string;
  title: Localized;
  sources: SourceFile[];
  bytecode: MethodBytecode[];
  apRounds: ApRound[];
  augmentation: GeneratedArtifact[];
  classes: { name: string; loader: 'bootstrap' | 'platform' | 'app' }[];
  hotMethods: HotMethod[];
  anonymousHotMethods: number;      // métodos "do resto da app" que entram na fila do JIT
  captions: Partial<Record<EventKind, Localized>>;
  refs: Partial<Record<EventKind, string>>;   // URL da fonte oficial
}

export type EventKind =
  | 'javac.parse' | 'ap.round' | 'javac.emit' | 'augment.generate' | 'native.analysis' | 'native.compile'
  | 'jvm.boot' | 'cl.load' | 'cl.scan' | 'reflection' | 'di.wire' | 'ready'
  | 'jit.enqueue' | 'jit.compiled' | 'jit.inline' | 'jit.deopt';

export interface TimelineEvent {
  lane: LaneId; phase: Phase; t: number;   // ms simulados desde o início da fase
  kind: EventKind; block: BlockId;
  data: Record<string, string | number | boolean>;
}
export interface Segment {
  lane: LaneId; phase: Phase; kind: EventKind; block: BlockId; start: number; end: number;
  label?: 'interp' | 'c1' | 'c2' | 'warm' | 'aot';   // só nos segmentos de warm-up (Task 8)
}
export interface LaneTimeline {
  lane: LaneId;
  buildEndMs: number;
  readyMs: number;                         // em ms de run
  segments: Segment[];                     // barras do modo comparação
  events: TimelineEvent[];                 // ordenados por (phase, t)
  throughput: { t: number; rps: number }[];// amostras de run, passo SIM_STEP_MS
}
export interface Timeline { scenarioId: string; params: Params; lanes: LaneTimeline[]; runEndMs: number; maxBuildMs: number }

export interface MethodState { id: string; tier: Tier | NativeTier; invocations: number; compiling: boolean }
export interface SimState {
  storyMs: number; phase: Phase; simMs: number;
  lanes: Record<LaneId, {
    activeSegment: Segment | null;
    loadedClasses: string[];
    methods: MethodState[];
    rps: number;
    ready: boolean;
    threads: { name: string; kind: 'app' | 'jit-c1' | 'jit-c2' | 'gc'; core: number | null }[];
    lastEvents: TimelineEvent[];   // até 5 mais recentes
  }>;
}
```

- [ ] **Step 1: Testes que falham** em `tests/unit/i18n.test.ts`:
  - `every UI string has non-empty pt and en`: para cada chave de `UI_STRINGS`, `pt.trim()` e `en.trim()` não vazios.
  - `detectLang`: `'pt-BR'→'pt'`, `'pt'→'pt'`, `'en-US'→'en'`, `'fr'→'en'`, `undefined→'en'`.
  - `t('lane.traditional','pt') === 'Framework tradicional (reflection em runtime)'`; em `en` `'Traditional framework (runtime reflection)'`.
- [ ] **Step 2:** `npm test` → FAIL (módulos ausentes).
- [ ] **Step 3:** Implementar arquivos. `UI_STRINGS` declarado `as const satisfies Record<string, Localized>` e `UiKey = keyof typeof UI_STRINGS`. Chaves iniciais: `lane.traditional`, `lane.quarkus-jvm` ("Quarkus (modo JVM)"/"Quarkus (JVM mode)"), `lane.native` ("Quarkus native (GraalVM AOT)"), `disclaimer.illustrative`, `model.version`, os 8 `block.*`, `ctrl.run|pause|step|reset|speed|share|view`, `mode.map|compare`, `movedToBuild.title`. Tasks seguintes adicionam chaves aqui.
- [ ] **Step 4:** `npm test && npm run check` → PASS.
- [ ] **Step 5:** Commit `feat: domain types and i18n core`.

---

### Task 3: Modelo de flags (ergonomia HotSpot, JDK 25)

**Files:**
- Create: `src/flags/rules.ts`
- Test: `tests/unit/flags.test.ts`

**Interfaces:**
- Consumes: `Params`, `Localized`.
- Produces:

```ts
export type FlagSource = 'default' | 'derived' | 'explicit';
export interface FlagValue { flag: string; value: string; source: FlagSource; area: 'cpu' | 'jit' | 'gc'; rule: Localized }
export function activeProcessorCount(p: Pick<Params,'cores'|'containerCpuLimit'>): number;
export function ciCompilerCount(activeCpus: number): { total: number; c1: number; c2: number };
export function computeFlags(p: Params): FlagValue[];
```

Regras (conferir contra `compilationPolicy.cpp`, `gcConfig`/`workerPolicy.cpp` e `os_linux.cpp` do JDK 25; se divergir, corrigir o teste e anotar no commit):
- `ActiveProcessorCount = containerCpuLimit === null ? cores : min(cores, max(1, ceil(containerCpuLimit)))` (cota/período; CPU shares ignoradas desde JDK 19 — dizer isso na `rule`).
- `CICompilerCount` (tiered): `log = floor(log2(n))`, `loglog = floor(log2(max(log,1)))`, `total = max(floor(log*loglog*3/2), 2)`, `c1 = max(floor(total/3),1)`, `c2 = max(total - c1, 1)`. Com `tieredStopAtLevel=1`: todos os threads são C1 (`c1=total, c2=0`). Com `tieredCompilation=false`: `c1=0, c2=total`.
- `ParallelGCThreads = n <= 8 ? n : 8 + floor((n-8)*5/8)`; `ConcGCThreads = max(floor((ParallelGCThreads+2)/4),1)` (área `gc`, mostradas como informação).
- `java.util.concurrent.ForkJoinPool.common.parallelism = max(n-1, 1)`.
- `TieredCompilation` e `TieredStopAtLevel`: `explicit` se diferentes do padrão (`true`, `4`), senão `default`.

- [ ] **Step 1: Testes que falham:**
  - `activeProcessorCount({cores:64,containerCpuLimit:2}) === 2`; `({cores:4,containerCpuLimit:0.5}) === 1`; `({cores:8,containerCpuLimit:null}) === 8`; `({cores:2,containerCpuLimit:16}) === 2`.
  - `ciCompilerCount(n).total` para `n = 1,2,4,8,16,64` → `2,2,3,4,12,18`; `ciCompilerCount(4)` → `{total:3,c1:1,c2:2}`.
  - `computeFlags` com `{cores:4, containerCpuLimit:null, beans:50, load:1000, tieredCompilation:true, tieredStopAtLevel:4}` contém `CICompilerCount=3 (derived)`, `ParallelGCThreads=4`, `ConcGCThreads=1`, `common.parallelism=3`.
  - `ParallelGCThreads` para `n=16` → `13`.
  - toda `FlagValue.rule` tem `pt` e `en` não vazios.
- [ ] **Step 2:** `npx vitest run tests/unit/flags.test.ts` → FAIL.
- [ ] **Step 3:** Implementar `src/flags/rules.ts`.
- [ ] **Step 4:** Mesmo comando → PASS.
- [ ] **Step 5:** Commit `feat: HotSpot ergonomics flag model`.

---

### Task 4: Projeto de conteúdo Java/Quarkus e extração

**Files:**
- Create: `content-src/pom.xml`, `content-src/processor/**` (annotation processor `@GenerateAccessors` → gera classe `<Nome>Accessors` com getters/setters), `content-src/orders-app/**` (Quarkus 3.x: `Order`, `Item`, `OrderService` com `@ApplicationScoped`/`@Inject`, `PriceCalculator.total(Order)` como método quente; `Item` anotado com `@GenerateAccessors`; um segundo subtipo `DiscountedItem` usado só a partir de certo ponto para forçar o call site polimórfico), `content-src/warmup-driver/**` (main que chama `OrderService.process` em laço, sem Quarkus, para `-XX:+PrintCompilation`), `content-src/scripts/extract.mjs`, `content-src/README.md`
- Create (saída commitada): `src/scenarios/orders/generated/sources.json`, `bytecode.json`, `ap-rounds.json`, `augmentation.json`, `jit-order.json`

**Interfaces:**
- Produces: JSONs que casam com `SourceFile[]`, `MethodBytecode[]`, `ApRound[]`, `GeneratedArtifact[]` da Task 2; `jit-order.json` = `{ method: string; tier: number; atMs: number; event: 'compiled'|'made-not-entrant' }[]` extraído do PrintCompilation (só para ordenar/validar o cenário, não usado em runtime).

- [ ] **Step 1:** Verificar pré-requisitos: `java -version` mostra 25, `mvn -v` ≥ 3.9. Se faltar, parar e reportar ao usuário (não instalar nada sem pedir).
- [ ] **Step 2:** `cd content-src && mvn -q package -DskipTests` → BUILD SUCCESS; `orders-app/target/quarkus-app/` existe.
- [ ] **Step 3:** `extract.mjs` (Node 22, sem dependências):
  - `sources.json`: lê os `.java` de `orders-app/src/main/java` (só as 5 classes do cenário).
  - `bytecode.json`: `javap -c -l -p` nas classes compiladas; parseia instruções e a `LineNumberTable` para preencher `line` em cada instrução.
  - `ap-rounds.json`: código gerado em `orders-app/target/generated-sources/annotations`; rodadas de `-XprintRounds` capturadas do log do `javac`.
  - `augmentation.json`: lista as classes em `target/quarkus-app/quarkus/generated-bytecode.jar`, classifica por nome (`_Bean`, `_ClientProxy`, `Config` → `di`/`proxy`/`config`), e inclui o `javap -c` resumido das 3 mais didáticas.
  - `jit-order.json`: roda `java -XX:+PrintCompilation -cp warmup-driver/target/classes …` por 10 s e filtra os métodos do cenário.
- [ ] **Step 4:** `node content-src/scripts/extract.mjs` → os 5 JSONs existem e `bytecode.json` tem `PriceCalculator.total` com toda instrução `line > 0`.
- [ ] **Step 5:** `content-src/README.md`: pré-requisitos, comando único para regenerar, e "revisar com o autor antes de publicar".
- [ ] **Step 6:** Commit `feat(content): real Java/Quarkus project and extraction for orders scenario` (não commitar `target/`; adicionar `content-src/**/target/` ao `.gitignore`).

---

### Task 5: Cenário `orders` e registry

**Files:**
- Create: `src/scenarios/orders/scenario.ts`, `src/scenarios/index.ts`
- Test: `tests/unit/scenario.test.ts`

**Interfaces:**
- Consumes: JSONs da Task 4, tipos da Task 2.
- Produces: `export const orders: Scenario`; `export const SCENARIOS: Record<string, Scenario>`; `export const DEFAULT_SCENARIO_ID = 'orders'`.

Valores: `hotMethods` = `PriceCalculator.total` (`callsPerRequest: 1`, `inlines: ['Item.price']`, `escapeAnalysis: true`, `polymorphicAfterMs: 40000`), `Item.price` (`callsPerRequest: 5`), `OrderService.process` (`callsPerRequest: 1`); `anonymousHotMethods: 60`. Captions e refs para todos os `EventKind` (refs: JVMS cap. 5 para `cl.*`, JEP 197/`-XX:+TieredCompilation` docs para `jit.*`, guia "Quarkus build-time" para `augment.generate`, docs GraalVM native-image para `native.*`, JLS/`javax.annotation.processing` para `ap.round`).

- [ ] **Step 1: Testes que falham:**
  - toda `instructions[].line` de `bytecode` existe como linha (1-based) em algum `sources[].code` da classe.
  - todo `hotMethods[].className.method` aparece em `bytecode`; todo id em `inlines` existe em `hotMethods`.
  - todo `EventKind` (lista exportada de `types.ts` como `EVENT_KINDS`) tem caption com `pt` e `en` não vazios e um `ref` que começa com `https://`.
  - `apRounds.length >= 2` (rodada que gera + rodada final vazia).
- [ ] **Step 2:** `npx vitest run tests/unit/scenario.test.ts` → FAIL.
- [ ] **Step 3:** Implementar (adicionar `export const EVENT_KINDS` em `types.ts`).
- [ ] **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat: orders scenario data`.

---

### Task 6: Motor — fases de build e startup por pista

**Files:**
- Create: `src/engine/constants.ts`, `src/engine/startup.ts`
- Test: `tests/unit/startup.test.ts`

**Interfaces:**
- Consumes: `Params`, `Scenario`, `Segment`, `TimelineEvent`, `LaneId`.
- Produces: `buildLane(lane: LaneId, s: Scenario, p: Params): { buildSegments: Segment[]; runSegments: Segment[]; events: TimelineEvent[]; buildEndMs: number; readyMs: number }`.

Constantes (ilustrativas, em `constants.ts`, todas exportadas): `JAVAC_BASE_MS=3000`, `JAVAC_PER_BEAN_MS=10`, `AP_MS=500`, `AUGMENT_BASE_MS=4000`, `AUGMENT_PER_BEAN_MS=15`, `NATIVE_BASE_MS=60000`, `NATIVE_PER_BEAN_MS=200`, `JVM_BOOT_MS=150`, `SCAN_PER_BEAN_MS=2`, `REFLECTION_PER_BEAN_MS=1.5`, `DI_PER_BEAN_MS=1`, `QUARKUS_START_PER_BEAN_MS=0.3`, `NATIVE_START_BASE_MS=15`, `NATIVE_START_PER_BEAN_MS=0.05`. Toda duração da fase run de startup é multiplicada por `startupCpuFactor = 1 / clamp(apc / 2, 0.5, 1)` (`apc = activeProcessorCount(p)`): com menos de 2 CPUs o startup fica até 2× mais lento.

Sequências:
- tradicional — build: `javac.parse`, `ap.round` (uma por `apRounds`), `javac.emit`; run: `jvm.boot`, `cl.scan`, `reflection`, `di.wire`, `ready`.
- quarkus-jvm — build: idem + `augment.generate`; run: `jvm.boot`, `di.wire` (curto, `QUARKUS_START_PER_BEAN_MS`), `ready`.
- native — build: idem quarkus + `native.analysis` (40%) + `native.compile` (60%) de `NATIVE_*`; run: `jvm.boot` com `NATIVE_START_*`, `ready`.
- `cl.load` para cada `classes[]` distribuído durante `jvm.boot`/`cl.scan` (tradicional/quarkus-jvm); native não emite `cl.load`.

- [ ] **Step 1: Testes que falham** (params base `{cores:4, containerCpuLimit:null, beans:50, load:1000, tieredCompilation:true, tieredStopAtLevel:4}`):
  - `buildEndMs`: tradicional < quarkus-jvm < native.
  - `readyMs`: native < quarkus-jvm < tradicional.
  - `beans: 50 → 500` aumenta `readyMs` da tradicional e `buildEndMs` do quarkus-jvm; o aumento de `readyMs` do quarkus-jvm é menor que 10% do aumento da tradicional.
  - native não tem evento `cl.load` nem segmento `cl.scan`.
  - segmentos de cada fase são contíguos (`seg[i].end === seg[i+1].start`) e começam em 0.
  - `cores:1` dá `readyMs` maior que `cores:4` para tradicional.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(engine): build and startup phases per lane`.

---

### Task 7: Motor — JIT e throughput

**Files:**
- Create: `src/engine/jit.ts`, `src/engine/throughput.ts` (constantes em `constants.ts`)
- Test: `tests/unit/jit.test.ts`

**Interfaces:**
- Consumes: `Params`, `Scenario`, `ciCompilerCount`, `activeProcessorCount` (Task 3), `readyMs` (Task 6).
- Produces:
  - `runJit(lane: 'traditional'|'quarkus-jvm', s: Scenario, p: Params, readyMs: number, runEndMs: number): { events: TimelineEvent[]; samples: { t: number; rps: number; methods: MethodState[]; compilingThreads: number }[] }`
  - `runNative(s: Scenario, p: Params, readyMs: number, runEndMs: number): { samples: { t: number; rps: number; methods: MethodState[]; compilingThreads: 0 }[] }`
  - `capacityRps(methods: MethodState[], callsPerRequest: Map<string, number>, appCpus: number): number`

Constantes: `SIM_STEP_MS=50`, `RUN_END_MS=120000`, `TIER3_INVOCATION_THRESHOLD=200`, `TIER4_INVOCATION_THRESHOLD=5000`, `COMPILE_THRESHOLD=10000` (não tiered), `C1_COMPILE_MS=50`, `C2_COMPILE_MS=400`, custo por chamada em µs: `COST_US = {0: 10, 1: 3, 3: 3.5, 4: 1, aot: 1.25}`.

Algoritmo (por passo de `SIM_STEP_MS`, a partir de `readyMs`; antes disso `rps = 0`):
```
apc        = activeProcessorCount(p); {c1,c2} = ciCompilerCount(apc) ajustado por tiered/stopAt
busy       = nº de threads compilando neste passo
appCpus    = max(0.25, apc - busy * 0.8)
capacity   = capacityRps(...)  = appCpus * 1e6 / Σ(callsPerRequest(m) * COST_US[tier(m)])   // anônimos: callsPerRequest 1
served     = min(p.load, capacity)
invocações += served * callsPerRequest * SIM_STEP_MS/1000
próximo tier: 0→3 ao passar TIER3 (ou 0→1 se stopAt=1); 3→4 ao passar TIER4 (desde a entrada no tier 3); sem tiered: 0→4 em COMPILE_THRESHOLD
enfileira (jit.enqueue); filas FIFO separadas C1/C2, cada thread compila um método por vez; duração = C*_COMPILE_MS * slowdown,
slowdown   = max(1, (min(p.load/1000, apc) + c1 + c2) / apc)
ao terminar: tier muda, evento jit.compiled; tier 4 com inlines → jit.inline; t ≥ polymorphicAfterMs → jit.deopt, tier volta a 0, contador zera
rps amostrado = capacity (o gráfico mostra capacidade, não tráfego servido — ver spec §6.3)
```
Native: todos os métodos `tier: 'aot'` desde `readyMs`, `capacity` com `appCpus = apc`, sem eventos de JIT.

- [ ] **Step 1: Testes que falham** (as regras aprovadas do spec §6.5; `rpsAt(lane, t)` helper local do teste; "pico" = média das amostras em `[100000,120000]`):
  - `cores 2` vs `8` (load fixo): tempo até 90% do pico da pista quarkus-jvm é maior com 2.
  - `load 200` vs `5000`: tempo até 90% do pico é maior com 200.
  - `tieredStopAtLevel:1`: atinge 90% do próprio pico antes do caso `4`, e pico < pico do caso `4`.
  - native idêntico com `tieredCompilation` true/false e `tieredStopAtLevel` 1/4.
  - pico native / pico quarkus-jvm ∈ `[0.75, 0.85]`.
  - cruzamento: existe `t` com `native > quarkus-jvm` e um `t' > t` com `quarkus-jvm > native`.
  - picos tradicional e quarkus-jvm diferem < 2%.
  - deopt: há `jit.deopt` para `PriceCalculator.total` em `t ≥ 40000` e um `jit.compiled` tier 4 do mesmo método depois dele.
  - **Review Focus 2:** para cada combinação de `cores ∈ {1,256}`, `containerCpuLimit ∈ {null,0.5}`, `beans ∈ {1,2000}`, `load ∈ {1,100000}`: toda amostra tem `Number.isFinite(rps) && rps >= 0`; e com `load ≥ 1000` a regra de cruzamento continua valendo.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. Se uma regra falhar por calibração, ajustar só constantes de `constants.ts`, nunca relaxar o teste. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(engine): tiered JIT model and throughput`.

---

### Task 8: `simulate`, `stateAt` e escala de tempo

**Files:**
- Create: `src/engine/simulate.ts`, `src/engine/state.ts`, `src/engine/timescale.ts`
- Test: `tests/unit/simulate.test.ts`

**Interfaces:**
- Consumes: Tasks 6 e 7.
- Produces:
  - `simulate(s: Scenario, p: Params): Timeline` — função pura; combina `buildLane` (Task 6) com `runJit`/`runNative` (Task 7) para as três pistas.
  - `STORY_BUILD_MS = 8000`, `STORY_STARTUP_MS = 6000`, `STORY_RUN_MS = 24000`, `STORY_TOTAL_MS = 38000`.
  - `toSim(storyMs: number, tl: Timeline): { phase: Phase; simMs: number }` — build: linear `[0,8000] → [0, maxBuildMs]`; run: `[8000,14000] → [0, 2000]` linear; `[14000,38000] → [2000, runEndMs]` linear.
  - `toStory(phase: Phase, simMs: number, tl: Timeline): number` (inversa).
  - `stateAt(tl: Timeline, s: Scenario, storyMs: number): SimState` — pura; clampa `storyMs` em `[0, STORY_TOTAL_MS]`.
  - `simulate` acrescenta às `segments` de run das pistas JVM os **segmentos de warm-up** depois de `readyMs`: `kind:'jit.compiled'`, `block:'engine'`, `label` = tier que carrega a maior parte do custo por requisição (`interp`/`c1`/`c2`), novo segmento a cada mudança; o último vira `label:'warm'` quando a capacidade passa de 95% do pico. Native: um segmento `label:'aot'`, `block:'native-image'`, de `readyMs` a `runEndMs`.
  - `threads` em `SimState`: `worker-1..N` (`N = min(apc * 2, 8)`, kind `app`) + uma thread por compilador (`C1 CompilerThread0..`, `C2 CompilerThread0..` conforme `ciCompilerCount`); núcleos `0..apc-1` atribuídos primeiro às threads JIT que estão compilando, depois às workers em round-robin; quem sobra fica `core: null` (fila de espera). Native: só workers.

- [ ] **Step 1: Testes que falham:**
  - `simulate` duas vezes com o mesmo input → `toEqual`.
  - `toStory(toSim(x))` ≈ `x` (±1) para `x ∈ {0, 4000, 8000, 10000, 14000, 30000, 38000}`.
  - `stateAt(tl, s, 25000)` é igual (`toEqual`) chamando antes `stateAt` em 30000 e 1000 (sem estado oculto) — **Review Focus 3**.
  - `stateAt(tl,s,-5)` e `stateAt(tl,s,1e9)` = estados de 0 e `STORY_TOTAL_MS`.
  - em `storyMs` de build, todas as pistas `ready === false` e `rps === 0`; ao fim, todas `ready === true`.
  - `lastEvents` tem no máximo 5 e estão em ordem crescente de `t`.
  - quarkus-jvm tem segmentos de run com `label` na ordem `interp`, …, `warm` (último); native tem exatamente um com `label:'aot'`.
  - com `cores:1` e uma thread JIT compilando, ao menos uma worker tem `core: null`.
- [ ] **Step 2:** FAIL. **Step 3:** implementar (`stateAt` usa busca binária nas amostras/eventos). **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(engine): simulate, stateAt and story timescale`.

---

### Task 9: Relógio de reprodução

**Files:**
- Create: `src/player/clock.svelte.ts`
- Test: `tests/unit/clock.test.ts`

**Interfaces:**
- Produces:

```ts
export interface Clock {
  readonly storyMs: number; readonly playing: boolean; readonly speed: number;
  play(): void; pause(): void; reset(): void;
  step(): void;               // avança até o próximo evento de qualquer pista (ou +500 story ms se não houver); pausa
  seek(storyMs: number): void;
  setSpeed(x: 0.25 | 0.5 | 1 | 2 | 4): void;
  tick(realDeltaMs: number): void;   // chamado pelo rAF; exposto para teste
  destroy(): void;
}
export function createClock(opts: { totalMs: number; eventStoryTimes: () => number[]; initialMs?: number; autoplay?: boolean }): Clock;
```
Estado com `$state` dentro da factory (nada em escopo de módulo). Ao chegar em `totalMs`, pausa.

- [ ] **Step 1: Testes que falham:** `tick(1000)` com speed 2 avança 2000; `seek(-10)` → 0; `seek(1e9)` → total; `step()` no fim não muda `storyMs`; `step()` vai ao próximo tempo de evento estritamente maior; `setSpeed` durante play muda o próximo `tick`; dois clocks independentes (`a.play(); b` continua pausado) — **Review Focus 5**.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat: per-instance playback clock`.

---

### Task 10: Configuração por URL e relato de altura

**Files:**
- Create: `src/embed/params.ts`, `src/embed/resize.ts`
- Test: `tests/unit/params.test.ts`

**Interfaces:**
- Produces:

```ts
export type Mode = 'map' | 'compare';
export interface ViewConfig {
  scenario: string; mode: Mode; lanes: LaneId[]; lane: LaneId; zoom: BlockId | null;
  t: number;            // story ms
  autoplay: boolean; speed: 0.25|0.5|1|2|4; lang: Lang | null; params: Params;
}
export const DEFAULT_PARAMS: Params;   // {cores:4, containerCpuLimit:null, beans:50, load:1000, tieredCompilation:true, tieredStopAtLevel:4}
export function parseConfig(q: URLSearchParams, knownScenarios: string[]): ViewConfig;
export function toQuery(c: ViewConfig): string;   // só campos diferentes do padrão
export function startHeightReporter(el: HTMLElement, target?: Window): () => void; // postMessage {type:'jvm-visualizer:height', height}
```
Chaves da URL: `scenario, mode, lanes (csv), lane, zoom, t (segundos story), autoplay (0/1), speed, lang, cores, cpuLimit, beans, load, tiered (0/1), stopAt (1/4)`. Padrões: `mode=compare`, `lanes=todas`, `lane=quarkus-jvm`, `zoom=null`, `t=0`, `autoplay=false`, `speed=1`, `lang=null` (detectar). Numéricos clampados aos limites de `Params`.

- [ ] **Step 1: Testes que falham:**
  - `toQuery(parseConfig(q))` round-trip para `?mode=map&lane=native&zoom=engine&t=12&lang=en&cores=8`.
  - **Review Focus 1:** `?zoom=foo&t=-5&lanes=&lang=fr&cores=abc&speed=3&scenario=nope&stopAt=2` → `zoom:null, t:0, lanes: todas, lang:null, cores:4, speed:1, scenario:'orders', tieredStopAtLevel:4`.
  - `cores=999` → 256; `cpuLimit=0` → `null`; `lanes=native,native,foo` → `['native']`.
  - `startHeightReporter` com `target` falso: ao disparar o `ResizeObserver` mockado, `postMessage` chamado com `{type:'jvm-visualizer:height', height: N}` e `'*'`; a função retornada desconecta.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat: URL config and iframe height reporting`.

---

### Task 11: Casca da UI — layout responsivo, barra, ajustes, flags, explicação

**Files:**
- Create: `src/ui/ResponsiveShell.svelte`, `src/ui/Toolbar.svelte`, `src/ui/panels/{Panel,SettingsPanel,FlagsPanel,ExplanationPanel}.svelte`; Modify: `src/ui/App.svelte`, `src/i18n/strings.ts`
- Test: `tests/unit/shell.test.ts`

**Interfaces:**
- Consumes: `parseConfig`, `createClock`, `simulate`, `stateAt`, `computeFlags`, `t`, `loc`.
- Produces: `App` props `{ embed: boolean; config?: Partial<ViewConfig> }` (o web component passa `config`; páginas leem `location.search`). `App` expõe via contexto (`setContext('jv', { clock, config, timeline, state, lang })`) com `state` derivado (`$derived(stateAt(...))`). `Panel` props `{ title: string; color: string; icon: string; count?: number; testid: string }` (título com cor, ícone e contador, à la JS Visualizer). `ResponsiveShell` com slots `controls`, `side` (ajustes+flags+explicação), `main`; mede a largura do próprio container (ResizeObserver, não `window`) e expõe `wide = width >= 900`.

Comportamento: Toolbar = Run/Pause, Step, Reset, slider de velocidade, seletor Mapa/Comparação, PT/EN, View (liga/desliga painéis), Compartilhar (abre `ShareDialog`, Task 15). Mudar um ajuste re-simula e mantém `storyMs`. Explicação mostra `captions[kind]` + link `refs[kind]` do evento mais recente da pista em foco. FlagsPanel mostra as `FlagValue` da área do bloco em foco (`engine`→`jit`, `cpu`→`cpu`, resto → todas), com selo `default/derived/explicit` e a `rule`. Rodapé com `disclaimer.illustrative` e `model.version`. `prefers-reduced-motion` → `autoplay` forçado a falso.

- [ ] **Step 1: Testes que falham** (`@testing-library/svelte`, mock de ResizeObserver com largura controlável):
  - largura 1200 → `settings-panel` e `main-view` visíveis juntos; largura 400 → aparece `tablist` e só uma aba visível.
  - clicar `Run` troca o rótulo para `Pause`; `Step` muda o tempo exibido.
  - mudar núcleos de 4 para 8 → FlagsPanel mostra `CICompilerCount` `4`.
  - trocar para EN → o título da pista tradicional vira `Traditional framework (runtime reflection)`.
  - texto do disclaimer presente.
  - desligar o painel Flags no menu View o remove; religar o traz de volta.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS + `npm run check`.
- [ ] **Step 5:** Commit `feat(ui): responsive shell, toolbar, settings, flags and explanation panels`.

---

### Task 12: Modo Comparação

**Files:**
- Create: `src/ui/compare/{CompareView,LaneBar,ThroughputChart}.svelte`
- Test: `tests/unit/compare.test.ts`

**Interfaces:**
- Consumes: `Timeline.lanes[].segments/throughput`, `toStory`, contexto `jv`.
- Produces: evento `onZoom({ lane: LaneId, block: BlockId })` (App troca para `mode='map'`, `lane`, `zoom=block`).

Layout como `mockups/compare.html`: três linhas (pistas ativas em `config.lanes`), colunas Build | Execução, segmentos com largura proporcional à duração **em story ms** e cor do tipo de trabalho; cursor vertical em `storyMs`; marcador "pronto" em `readyMs`. Gráfico SVG req/s × tempo (só fase run, eixo x em story ms), uma polilinha por pista (cores: tradicional `#fbbf24`, quarkus-jvm `#f472b6`, native `#fb7185` tracejada), área à direita do cursor esmaecida. Toggle por pista.

- [ ] **Step 1: Testes que falham:** renderiza 3 `lane-row`; desmarcar native deixa 2; clique num segmento `label:'c2'` da quarkus-jvm chama `onZoom({lane:'quarkus-jvm', block:'engine'})`; clique em `augment.generate` → `block:'augmentation'`; existe uma `polyline` por pista ativa; disclaimer visível.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(ui): comparison mode with lane bars and throughput chart`.

---

### Task 13: Mapa — visão geral, seletor de pista, zoom e breadcrumb

**Files:**
- Create: `src/ui/map/{MapView,LaneSelector,Breadcrumb,MovedToBuild}.svelte`, `src/ui/map/blocks/{Source,Javac,ClassLoading,Memory,Engine,Cpu}Block.svelte` (só a miniatura nesta task: prop `zoomed=false`)
- Test: `tests/unit/map.test.ts`

**Interfaces:**
- Produces: cada bloco recebe `{ lane: LaneId; zoomed: boolean }` e lê o resto do contexto. `MapView` decide: `zoom === null` → grade 2×3 como `mockups/jvm-map.html` (nível 1); senão → bloco ampliado com `zoomed=true`, `Breadcrumb` (`JVM › <bloco>`). Para `lane === 'native'` e `zoom ∈ {'classloading','engine'}` → `MovedToBuild` (mensagem + botão que abre `zoom='native-image'`). Transição de zoom: `scale`+`fade` de 250 ms a partir do retângulo do bloco; com reduced-motion, corte seco.

Miniaturas (nível 1): Source = código com linha ativa destacada (linha do método do evento mais recente); Javac = lista de bytecode do método ativo; ClassLoading = contadores por loader; Memory = Metaspace (classes carregadas) + stacks por thread + mini-grade de heap estática ilustrativa (ver spec: GC fora da v1); Engine = chips de tier por método nomeado + barra de code cache; Cpu = um quadrado por `activeProcessorCount` com a thread que ocupa.

- [ ] **Step 1: Testes que falham:** nível 1 mostra 6 blocos (`block-source` … `block-cpu`); clicar `block-engine` mostra breadcrumb `JVM › Execution engine`; clicar `JVM` no breadcrumb volta; `lane=native` + zoom engine → `moved-to-build` visível com botão que leva a `native-image`; com `cores=2` o bloco CPU tem 2 núcleos; com `cpuLimit=1, cores=64` tem 1.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(ui): JVM map overview with lane selector and zoom`.

---

### Task 14: Vistas de zoom detalhadas

**Files:**
- Modify: `src/ui/map/blocks/{Source,Javac,ClassLoading,Engine,Cpu}Block.svelte` (ramo `zoomed`)
- Create: `src/ui/map/build/{Augmentation,NativeImage}View.svelte`
- Test: `tests/unit/zooms.test.ts`

**Interfaces:**
- Consumes: `Scenario.apRounds/bytecode/augmentation/hotMethods/classes`, `SimState.lanes[lane]`, `computeFlags`.

Conteúdo exigido (spec §6.2/§6.3):
- **Javac**: pipeline parse → rodadas de AP (cada `ApRound`: anotações vistas e arquivos gerados, código gerado aparece e "entra" na compilação) → emit; fonte ↔ bytecode lado a lado com a linha ativa e suas instruções destacadas juntas.
- **ClassLoading**: árvore bootstrap/platform/app; ordem de carregamento; fases load → verify → link → init por classe; na tradicional, faixa "scan + reflection" com custo crescendo com `beans`.
- **Engine**: barra de contador por método nomeado com marcas em 200/5000 (ou 10000 sem tiered); tier atual (interp/C1/C2) colorido; fila C1/C2; selo "inlined Item.price" e "escape analysis: alocação eliminada" em tier 4; animação de deopt (volta a interp, rótulo "call site ficou polimórfico"); ocupação do code cache.
- **Cpu**: núcleos como pistas; threads app/jit-c1/jit-c2 agendadas; quando threads > núcleos, fila de espera; nota com `ActiveProcessorCount` máquina × container.
- **AugmentationView**: lista dos `augmentation` por `kind` com o código; texto "isto rodaria no startup na pista tradicional".
- **NativeImageView**: análise de alcançabilidade (classes alcançadas a partir do main), inicialização em build time, geração de código de máquina; nota "sem PGO na GraalVM Community".

- [ ] **Step 1: Testes que falham** (seek em tempos escolhidos com `toStory`): no `t` do primeiro `ap.round`, Javac zoom mostra o nome do arquivo gerado; Engine zoom após o `jit.compiled` tier 4 de `PriceCalculator.total` mostra `C2` e `Item.price` inlined; após `jit.deopt` mostra interp e o rótulo de polimórfico; com `tieredCompilation=false` as marcas mostram `10000`; Cpu com `cores=1` mostra fila de espera quando há thread JIT compilando; AugmentationView lista ≥1 item `di`.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(ui): detailed zoom views and build views`.

---

### Task 15: Boas-vindas, tour e compartilhar

**Files:**
- Create: `src/ui/onboarding/Tour.svelte`, `src/ui/share/ShareDialog.svelte`; Modify: `src/ui/App.svelte`, `src/i18n/strings.ts`
- Test: `tests/unit/onboarding.test.ts`

**Interfaces:**
- Consumes: `toQuery`, contexto `jv`.

Tour: aparece na primeira visita da página em tela cheia (`localStorage['jv.toured']`), nunca no embed; passos destacando barra, ajustes, mapa, comparação, flags, explicação; "Pular". ShareDialog: gera `https://<origem>/<base>/embed.html?<toQuery(config atual)>`, o snippet `<iframe src="…" style="width:100%;border:0" loading="lazy"></iframe>` com o script de auto-altura de 6 linhas (ouve `jvm-visualizer:height`), e o snippet `<script type="module" src="…/wc/jvm-visualizer.js"></script><jvm-visualizer …atributos></jvm-visualizer>`; botão copiar.

- [ ] **Step 1: Testes que falham:** tour aparece com `localStorage` vazio e não aparece após "Pular"; não aparece com `embed:true`; com `mode=map, zoom=engine, lang=en` o snippet contém `mode=map`, `zoom=engine`, `lang=en` e não contém `cores=` (padrão).
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(ui): welcome tour and share/embed dialog`.

---

### Task 16: Web component, embed, deploy e testes ponta a ponta

**Files:**
- Create: `src/wc.ts`, `vite.wc.config.ts`, `playwright.config.ts`, `tests/e2e/embed.spec.ts`, `tests/e2e/host.html`, `.github/workflows/pages.yml`, `README.md`; Modify: `src/embed.ts`, `package.json`

**Interfaces:**
- Consumes: `App`, `parseConfig`, `startHeightReporter`.
- Produces: `<jvm-visualizer>` com atributos iguais às chaves da URL (`scenario`, `mode`, `zoom`, `lang`, `cores`, …), Shadow DOM, estilos embutidos; build em `dist/wc/jvm-visualizer.js` (`vite build -c vite.wc.config.ts`, lib mode, `compilerOptions.customElement: true` só nesse build). `embed.ts`: lê `location.search`, inicia `startHeightReporter`, e só cria o clock em autoplay quando `IntersectionObserver` reporta visível.

- [ ] **Step 1: Testes e2e que falham** (`tests/e2e/host.html` é uma página "de blog" com um `<iframe>` do embed e dois `<jvm-visualizer>`; servida por `vite preview`):
  - **RF4:** viewport 360×800: iframe sem overflow horizontal (`scrollWidth <= clientWidth`), `tablist` visível.
  - **RF4:** iframe abaixo da dobra com `autoplay=1`: após 1 s ainda em `t=0`; rolar até ele → tempo avança.
  - **RF4:** `emulateMedia({reducedMotion:'reduce'})` + `autoplay=1` → continua pausado.
  - **RF5:** clicar Run no primeiro `<jvm-visualizer>` não muda o tempo do segundo.
  - altura: o host recebe `jvm-visualizer:height` e ajusta o iframe (altura > 400).
  - **RF1:** `embed.html?zoom=foo&t=-5&lang=fr` renderiza `app-root` sem erro no console.
- [ ] **Step 2:** `npm run build && npx playwright test` → FAIL.
- [ ] **Step 3:** Implementar `wc.ts`, `embed.ts`, configs; script `build` passa a rodar os dois builds.
- [ ] **Step 4:** `npm run build && npx playwright test` → PASS. Verificar orçamento: `gzip -c dist/assets/embed-*.js | wc -c` ≤ 153600.
- [ ] **Step 5:** `.github/workflows/pages.yml`: em push na `main`, Node 22, `npm ci`, `npm test`, `npm run build`, `actions/upload-pages-artifact` com `dist`, `actions/deploy-pages`. `README.md`: o que é, como rodar, como embutir (iframe e web component, tabela de parâmetros), como regenerar conteúdo (`content-src/README.md`).
- [ ] **Step 6:** Commit `feat: web component, embed behaviour, e2e tests and Pages deploy`.

---

## Fora deste plano (fases seguintes do spec §9)

Zoom de memória/GC e troca de GC; threads e núcleos a fundo; gerador de configuração (reaproveita `src/flags/rules.ts`). Revisão técnica do conteúdo pelo autor antes de publicar o primeiro post.
