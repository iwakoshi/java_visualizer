# Configuration Generator Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A page, `config.html`, that turns an app's resources, priority and optional measurements into explained, copyable Kubernetes, Helm and systemd files.

**Architecture:**
- `src/config/model.ts` (input → result) and `src/config/outputs.ts` (result → file text) are pure.
- `src/config/form.ts` validates what the reader typed and reads and writes the URL.
- `src/ui/config/` renders. The visualizer only gains a link.

**Tech Stack:** Svelte 5 runes, TypeScript 5, Vite 8, vitest + @testing-library/svelte (jsdom), Playwright. New dev dependency, tests only: `yaml`.

**Spec:** `docs/superpowers/specs/2026-12-26-config-generator-design.md`. §5 and §6 are binding.

## Global Constraints

- The simulation's throughput and pauses never enter a calculation. The page never promises performance; "ponto de partida, não benchmark" stays visible.
- Every value shows its origin: JVM rule, your measurement, official guide or our recommendation.
- No file on screen that does not match the input: an invalid or impossible input shows its reason and no file.
- Measurements never enter a URL, storage or a request.
- Memory in MiB: `Mi` in Kubernetes and Helm, `M` in systemd (base 1024), `m` in `-Xmx`.
- Model: JDK 25.
- Every string in PT and EN. Config strings live in `src/config/strings.ts`, not in `src/i18n/strings.ts`, so the web component does not carry them.
- The page does not widen at 360 px; only code blocks scroll sideways. Errors and warnings are never told by color alone.
- Published links, embeds and the web component behave as before. `threadsCompat.test.ts` and `jitCompat.test.ts` never change.
- No new runtime dependency.
- Tests: `npx vitest run --maxWorkers=3`. Commit only on `feat/config-generator`. Never push.

## Review Focus

1. **A half-typed or odd number** (`""`, `2.048`, `1,5`, `-1`, `1e3`): expect an error on that field and no file, never a file for another number. Test in Task 3.
2. **Measurements larger than the memory:** expect the reason and the minimum memory, and that this minimum then works. Test in Task 1.
3. **CPU below 1, and no CPU limit:** expect `500m` and `50%`, and `ActiveProcessorCount` with no limit line. Test in Task 2.
4. **Switching JVM to native with 256 MiB typed, and back:** 256 is valid only on native. Expect the error to appear and go. Test in Task 3.
5. **Sharing after typing measurements:** expect a link without them, and a sentence saying so. Tests in Tasks 3 and 4.

---

### Task 1: The model

**Files:**
- Create: `src/config/model.ts`, `tests/unit/configModel.test.ts`

**Interfaces:**
- Consumes: `activeProcessorCount` from `src/flags/rules.ts`; `Collector` from `src/engine/types.ts`.
- Produces:

```ts
export type AppKind = 'jvm' | 'native';
export type Priority = 'balanced' | 'throughput' | 'latency' | 'footprint';
export interface ConfigInput {
  app: AppKind; cpu: number; limitCpu: boolean; memMb: number; priority: Priority; waits: boolean;
  liveMb: number | null; offHeapMb: number | null;
}
export const DEFAULT_INPUT: ConfigInput; // jvm, 2, true, 2048, balanced, false, null, null
export type Origin = 'jvm' | 'measured' | 'guide' | 'ours';
export type WarningId = 'collector-set' | 'memory-short' | 'live-tight' | 'one-cpu' | 'one-cpu-latency'
  | 'reserve-floor' | 'cpu-throttled' | 'serial-big-heap' | 'zgc-memory' | 'no-measurements' | 'waits';
export interface Warning { id: WarningId; mb?: number }            // memory-short: memory needed; reserve-floor: the reserve used
export type CollectorWhy = 'native' | 'one-cpu' | 'footprint' | 'throughput' | 'latency-zgc' | 'latency-g1' | 'balanced';
export interface ConfigPlan {
  ok: true; heapMb: number; reserveMb: number; limitMb: number; cpus: number;
  collector: Collector; collectorWhy: CollectorWhy; options: string[]; warnings: Warning[];
  origins: { heap: Origin; reserve: Origin; limit: Origin; collector: Origin };
}
export interface ConfigRefusal { ok: false; reason: 'no-heap' | 'live-too-big'; minMemMb: number }
export function planConfig(i: ConfigInput): ConfigPlan | ConfigRefusal;
```

**The calculation** (`up(x, n)` and `down(x, n)` round to a multiple of `n`):
- `floor` = 128 on JVM, 64 on native; `measured` = `max(floor, ⌈offHeapMb × 1.2⌉)`.
- `reserve(heap)` = `measured` if measured; else JVM `max(256, ⌈heap / 3⌉)`, native `max(64, ⌈heap / 4⌉)`.
- `fit` = `down(…, 16)` of: `memMb − measured` if measured; else JVM `min(memMb − 256, memMb × 0.75)`, native `min(memMb − 64, memMb × 0.8)`.
- `wanted` = `max(64, up(liveMb × factor, 16))`; factor 4 for `throughput` and `latency`, 3 for `balanced`, 2 for `footprint`.
- Refuse with `live-too-big` when `liveMb !== null && fit <= liveMb`, else with `no-heap` when `fit < 64`. `minMemMb` = `up(h + reserve(h), 64)`, with `h = max(64, up((liveMb ?? 0) × 1.5, 16))`.
- `heapMb` = `liveMb === null ? fit : min(fit, wanted)`. `limitMb` = `memMb` when `liveMb === null` or `fit < wanted`; else `min(memMb, up(heapMb + reserve(heapMb), 64))`.
- Collector: spec §5.2, top row first, with the ZGC cut on the final `heapMb`. Origins: `guide` for `native`, `one-cpu`, `throughput`, `latency-zgc`, `balanced`; `ours` for `footprint`, `latency-g1` and `latency-one-cpu` (JVM, 1 CPU, priority `latency`: Serial, but the guide says so only without pause goals).
- Origins: `heap` is `measured` when `liveMb !== null` and `fit >= wanted`, else `ours`; `reserve` is `measured` when `offHeapMb !== null` and the floor did not apply, else `ours`; `limit` is `measured` only when both are.
- Options, in order. JVM: `-Xmx{heap}m`, `-XX:+Use{Serial|Parallel|G1|Z}GC`, `-XX:+ExitOnOutOfMemoryError`, then `-XX:ActiveProcessorCount={cpus}` only without a CPU limit. Native: only `-Xmx{heap}m`.

| Warning | When |
| --- | --- |
| `memory-short` | `liveMb` set and `fit < wanted`; `mb = up(wanted + reserve(wanted), 64)` |
| `live-tight` | `liveMb` set and `heapMb < 1.5 × liveMb` |
| `reserve-floor` | `offHeapMb` set and `⌈offHeapMb × 1.2⌉ < floor`; `mb` = the floor |
| `one-cpu` | `limitCpu`, `cpus === 1`, priority not `latency` |
| `one-cpu-latency` | `cpus === 1`, priority `latency`, and JVM or `limitCpu` |
| `cpu-throttled` | `limitCpu` and `cpu < 1` |
| `serial-big-heap` | Serial and `heapMb > 4096` |
| `zgc-memory` | ZGC |
| `collector-set` | JVM |
| `no-measurements` | either measurement missing |
| `waits` | `waits` |

Warnings come in the table's order.

- [ ] **Step 1: Write the failing tests** in `configModel.test.ts`, with `plan(over)` = `planConfig({ ...DEFAULT_INPUT, ...over })`:
  - Spec §5.1: `{}` → 1536 / 512 / 2048; `{ memMb: 512 }` → 256 / 256 / 512; `{ liveMb: 200, offHeapMb: 220 }` → 608 / 264 / 896 (heap / reserve / limit).
  - Native: `{ app: 'native', memMb: 128 }` → 64 / 64 / 128, options `['-Xmx64m']`, collector `serial`.
  - One test per row of §5.2. Latency with 4096 → ZGC (heap 3072); with 2048 → G1 and `latency-g1`; every priority with `cpu: 1` → Serial.
  - Options of the default: `['-Xmx1536m', '-XX:+UseG1GC', '-XX:+ExitOnOutOfMemoryError']`; with `limitCpu: false, cpu: 2.5` they end in `-XX:ActiveProcessorCount=3`.
  - Each warning once present and once absent. `{ liveMb: 600, offHeapMb: 220 }` → heap 1776, `memory-short` with `mb: 2112`.
  - Refusals: `{ memMb: 512, liveMb: 300 }` → `live-too-big`, `minMemMb: 768`; `{ memMb: 512, offHeapMb: 500 }` → `no-heap`, `minMemMb: 704`.
  - Sweep over app, `cpu` [0.25, 1, 2, 64], `limitCpu`, `memMb` [128 (native only), 512, 1000, 2048, 65536], every priority, `liveMb` [null, 1, 200, 5000], `offHeapMb` [null, 1, 300]. When `ok`: `heapMb + reserveMb <= limitMb <= memMb`, `heapMb % 16 === 0`, `heapMb >= 64`, `heapMb > (liveMb ?? 0)`, all integers. When refused: the same input with `memMb: minMemMb` is `ok`. Assert that both outcomes occurred.
- [ ] **Step 2:** `npx vitest run tests/unit/configModel.test.ts` — FAIL, module not found.
- [ ] **Step 3:** Implement `src/config/model.ts`. If an example above disagrees with the calculation, stop and report; do not bend either.
- [ ] **Step 4:** Same command — PASS.
- [ ] **Step 5:** Commit `feat: memory and collector model of the config generator`.

---

### Task 2: The files

**Files:**
- Create: `src/config/outputs.ts`, `tests/unit/configOutputs.test.ts`
- Modify: `package.json`, `package-lock.json` (`npm i -D yaml`)

**Interfaces:**
- Consumes: `ConfigInput`, `ConfigPlan`.
- Produces:

```ts
export type Target = 'kubernetes' | 'helm' | 'systemd';
export interface OutputFile { name: string; text: string }  // text ends with one newline
/** Helm returns two: values.yaml, then the lines for deployment.yaml. The others return one. */
export function outputFiles(target: Target, i: ConfigInput, p: ConfigPlan, lang: Lang): OutputFile[];
```

App name: `minha-app` in PT, `my-app` in EN. The default input in PT gives exactly:

`deployment.yaml` (Kubernetes)

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: minha-app
spec:
  selector:
    matchLabels:
      app: minha-app
  template:
    metadata:
      labels:
        app: minha-app
    spec:
      containers:
        - name: minha-app
          image: registry.example.com/minha-app:1.0.0
          env:
            # O -Xmx foi calculado para este limite de memória: se mudar um, refaça o outro.
            - name: JAVA_TOOL_OPTIONS
              value: "-Xmx1536m -XX:+UseG1GC -XX:+ExitOnOutOfMemoryError"
          resources:
            requests:
              cpu: 2000m
              memory: 2048Mi
            limits:
              cpu: 2000m
              memory: 2048Mi
```

`values.yaml` (Helm)

```yaml
# O -Xmx foi calculado para este limite de memória: se mudar um, refaça o outro.
env:
  - name: JAVA_TOOL_OPTIONS
    value: "-Xmx1536m -XX:+UseG1GC -XX:+ExitOnOutOfMemoryError"
resources:
  requests:
    cpu: 2000m
    memory: 2048Mi
  limits:
    cpu: 2000m
    memory: 2048Mi
```

`templates/deployment.yaml` (Helm, inside the container; native uses `args` in both places)

```yaml
          {{- with .Values.env }}
          env:
            {{- toYaml . | nindent 12 }}
          {{- end }}
```

`minha-app.service` (systemd)

```ini
[Unit]
Description=minha-app
Wants=network-online.target
After=network-online.target

[Service]
User=minha-app
# O -Xmx foi calculado para este MemoryMax: se mudar um, refaça o outro.
ExecStart=/usr/bin/java -Xmx1536m -XX:+UseG1GC -XX:+ExitOnOutOfMemoryError -jar /opt/minha-app/app.jar
MemoryMax=2048M
CPUQuota=200%
Restart=on-failure
# O processo termina com 143 quando recebe o SIGTERM do systemctl stop.
SuccessExitStatus=143

[Install]
WantedBy=multi-user.target
```

- EN comments: `# -Xmx was computed for this memory limit: if you change one, redo the other.` / `# -Xmx was computed for this MemoryMax: if you change one, redo the other.` / `# The process exits with 143 when systemctl stop sends SIGTERM.`
- Native: no `env`; the comment, then `args:` with `- "-Xmx…m"`. In systemd, `ExecStart=/opt/minha-app/minha-app -Xmx…m`; the 143 comment and line stay (GraalVM 25 installs exit handlers by default).
- Without a CPU limit: no `limits.cpu` and no `CPUQuota`; `requests.cpu` stays.

- [ ] **Step 1: Write the failing tests:** the four texts above, exact; the native variant of each; EN names and comments; `cpu: 0.5` → `500m` and `CPUQuota=50%`; `limitCpu: false` drops both limits. Over the Task 1 sweep, parse Kubernetes and `values.yaml` with `yaml` and check that `limits.memory` equals `requests.memory` equals `${limitMb}Mi`, that the options string equals `options.join(' ')`, and that no text contains `NaN`, `undefined`, `null` or a tab.
- [ ] **Step 2:** `npx vitest run tests/unit/configOutputs.test.ts` — FAIL, module not found.
- [ ] **Step 3:** Implement with string templates.
- [ ] **Step 4:** Same command — PASS.
- [ ] **Step 5:** Commit `feat: Kubernetes, Helm and systemd files of the config generator`.

---

### Task 3: The page

**Files:**
- Create: `config.html`, `src/config.ts`, `src/config/form.ts`, `src/config/strings.ts`, `src/ui/config/ConfigPage.svelte`, `src/ui/config/InputForm.svelte`, `src/ui/config/ResultView.svelte`, `tests/unit/configForm.test.ts`, `tests/unit/configPage.test.ts`
- Modify: `vite.config.ts` (input `config: 'config.html'`), `tests/unit/i18n.test.ts` (cover the new strings the way it covers `UI_STRINGS`)

**Interfaces:**
- Consumes: Tasks 1 and 2; `detectLang` from `src/i18n/i18n.ts`; `startHeightReporter` from `src/embed/resize.ts`.
- Produces, in `form.ts`:

```ts
/** What the reader typed: numbers stay text until they are valid. */
export interface RawInput {
  app: AppKind; cpu: string; limitCpu: boolean; memMb: string; priority: Priority; waits: boolean;
  liveMb: string; offHeapMb: string;
}
export type NumberField = 'cpu' | 'memMb' | 'liveMb' | 'offHeapMb';
export const LIMITS: { cpu: [0.25, 64]; memMb: Record<AppKind, [number, number]>; measured: [1, 65536] };
export function readForm(raw: RawInput): { input: ConfigInput | null; errors: Partial<Record<NumberField, 'number' | 'range' | 'step'>> };
export function parseForm(q: URLSearchParams): { raw: RawInput; lang: Lang | null };
export function formQuery(i: ConfigInput, lang: Lang): string;   // no leading '?'; never the measurements
```

- `ConfigPage` props: `{ search?: string }`, default `location.search`.

**Rules:**
- CPU accepts `.` or `,` as the decimal mark, at most one, digits only (`/^\d+([.,]\d+)?$/`); a multiple of 0.25, else `step`. Memory and measurements accept only `/^\d+$/`, so `2.048` is `number`, never 2. Spaces around are ignored. An empty measurement is `null`; an empty CPU or memory is `number`.
- URL keys: `app=native`, `cpu`, `limitCpu=0`, `mem`, `priority=throughput|latency|footprint`, `waits=1`, `lang=pt|en`. Only non-default values are written, and `lang` always. An invalid value falls back to the default. `live` and `offHeap` in a URL are ignored.
- Text inputs with `inputmode`, linked to their error by `aria-describedby`, with `aria-invalid`. App and priority are radio groups. Measurements sit in a `<details>` titled "Medi minha app (opcional)" / "I measured my app (optional)".
- With an error or a refusal, the result area shows only the reason. It is a polite live region holding the short summary (heap, reserve, limit), not the files.
- Files sit in `role="tablist"` tabs with arrow keys, the selected target kept while the input changes. Each file has its name and its copy button, with the copy fallback of `ShareDialog.svelte` (select the text).
- `collector-set` shows only on Kubernetes and Helm. On native, those tabs say that `args` replaces the image's `CMD`.
- "Por que estes valores" lists: heap, reserve, limit, collector, `ExitOnOutOfMemoryError` (`ours`) and the CPUs the JVM sees: reason `cpus` (`jvm`) with a CPU limit, `processors` (`ours`) without one. Native lists only heap, reserve, limit and collector.
- The note "ponto de partida" sits under the title, not in the footer.
- Same palette and font as the app. Two columns from 760 px of container width, one below.
- Test ids: `config-root`, `config-summary`, `config-refusal`, `config-warning` (with `data-id`), `config-file` (with `data-name`), `config-reason` (with `data-id`).

**Copy** (binding; `{…}` are values; the implementer writes plain labels not listed, in the same tone):

| Key | PT | EN |
| --- | --- | --- |
| title | Gerador de configuração | Configuration generator |
| note | Ponto de partida, não benchmark · modelo: JDK 25 | A starting point, not a benchmark · model: JDK 25 |
| private | Tudo é calculado no seu navegador. Nada é enviado. | Everything is computed in your browser. Nothing is sent. |
| placeholder, Kubernetes (none on Helm) | Troque {app} e a imagem pelos seus. | Replace {app} and the image with your own. |
| placeholder, systemd | Troque {app}, o usuário e os caminhos pelos seus. | Replace {app}, the user and the paths with your own. |
| help live | Na JVM: `jcmd <pid> GC.run` e depois `jcmd <pid> GC.heap_info`. Some o "used" de cada geração (no Serial e no Parallel, a nova aparece com 0K) e divida por 1024 se estiver em K. O GC.run pausa a app: faça num teste de carga, não em horário de pico. | On the JVM: `jcmd <pid> GC.run`, then `jcmd <pid> GC.heap_info`. Add up the "used" of each generation (on Serial and Parallel, the young one shows 0K) and divide by 1024 if it is in K. GC.run pauses the app: do it in a load test, not at peak time. |
| help offHeap, JVM | Suba a app com `-XX:NativeMemoryTracking=summary` e, sob carga, rode `jcmd <pid> VM.native_memory summary scale=MB`: "committed" do Total menos o do Java Heap. | Start the app with `-XX:NativeMemoryTracking=summary` and, under load, run `jcmd <pid> VM.native_memory summary scale=MB`: "committed" of Total minus the one of Java Heap. |
| help offHeap, native | No Linux, use o pico do processo inteiro (VmHWM em /proc/<pid>/status). Ele vem em kB (divida por 1024) e já inclui o heap: a conta fica segura, mas pode pedir bem mais memória que o necessário. | On Linux, use the peak of the whole process (VmHWM in /proc/<pid>/status). It is in kB (divide by 1024) and already includes the heap: the result is safe, but may ask for much more memory than needed. |
| reserve-floor | A medição fora do heap parece baixa demais. Usamos {mb} MiB de reserva: confira a medição. | The off-heap measurement looks too low. We used a reserve of {mb} MiB: check the measurement. |
| no-heap | A memória não basta: sobram menos de 64 MiB para o heap. Mínimo para esta entrada: {mb} MiB. | Not enough memory: less than 64 MiB is left for the heap. Minimum for this input: {mb} MiB. |
| live-too-big | O heap vivo medido não cabe nesta memória. Mínimo para esta entrada: {mb} MiB. | The measured live heap does not fit in this memory. Minimum for this input: {mb} MiB. |
| origin | regra da JVM · medição sua · guia oficial · recomendação nossa | JVM rule · your measurement · official guide · our recommendation |
| memory-short | Para a folga recomendada seriam {mb} MiB. Com menos, o GC trabalha mais vezes. | The recommended headroom needs {mb} MiB. With less, the GC runs more often. |
| live-tight | O heap está muito perto do que a app mantém vivo. O GC pode rodar quase o tempo todo. | The heap is very close to what the app keeps alive. The GC may run almost all the time. |
| one-cpu | Com 1 CPU, a app, o GC e o JIT disputam o mesmo núcleo. | With 1 CPU, the app, the GC and the JIT compete for the same core. |
| one-cpu-latency | Com 1 CPU usamos o Serial, que para a app durante toda a coleta. Para latência baixa, dê 2 CPUs ou mais. | With 1 CPU we use Serial, which stops the app for the whole collection. For low latency, give it 2 or more CPUs. |
| cpu-throttled | Abaixo de 1 CPU, a JVM conta 1, mas o limite freia o processo. A partida é a que mais sofre. | Below 1 CPU the JVM counts 1, but the limit throttles the process. Startup suffers the most. |
| serial-big-heap | O Serial coleta com uma thread só: com heap acima de 4 GiB, as pausas podem ser longas. | Serial collects with a single thread: with a heap above 4 GiB, pauses can be long. |
| zgc-memory | O ZGC costuma usar mais memória que os outros. Se você mediu com outro coletor, meça de novo com ele. | ZGC usually needs more memory than the others. If you measured with another collector, measure again with it. |
| image-heap (note, JVM, Kubernetes and Helm, right after collector-set) | Se o comando da imagem ou `JDK_JAVA_OPTIONS` já define `-Xmx`, ele vence o daqui e o limite deixa de servir: tire-o de lá. | If the image's command or `JDK_JAVA_OPTIONS` already sets `-Xmx`, it beats the one here and the limit no longer fits: remove it there. |
| collector latency-one-cpu | Com um processador só, preferimos o Serial: os coletores concorrentes disputariam o núcleo com a app. | On a single processor we prefer Serial: the concurrent collectors would compete with the app for the core. |
| collector-set | Se a imagem já escolhe outro coletor, a JVM não inicia ("Multiple garbage collectors selected"). Confira as opções da imagem. | If the image already picks another collector, the JVM does not start ("Multiple garbage collectors selected"). Check the image's options. |
| no-measurements | Sem as duas medições, parte da memória saiu de uma regra geral. Meça a app e refaça a conta. | Without both measurements, part of the memory comes from a rule of thumb. Measure the app and redo the numbers. |
| waits | Com muita espera, threads virtuais podem ajudar: `spring.threads.virtual.enabled=true` no Spring Boot, `@RunOnVirtualThread` no Quarkus. | With a lot of waiting, virtual threads can help: `spring.threads.virtual.enabled=true` in Spring Boot, `@RunOnVirtualThread` in Quarkus. |
| native args | `args` substitui o CMD da imagem. Se a imagem inicia a app pelo CMD, sem ENTRYPOINT, ponha o comando antes das opções. | `args` replaces the image's CMD. If the image starts the app through CMD, with no ENTRYPOINT, put the command before the options. |
| helm values | Substitua o `resources` que já existe no seu values.yaml; não deixe dois. | Replace the `resources` already in your values.yaml; do not leave two. |
| helm template | O modelo do `helm create` não usa este campo. Inclua estas linhas no container; se o seu modelo já tem `{field}`, junte os dois: | The `helm create` template does not use this field. Add these lines to the container; if your template already has `{field}`, merge the two: |

Reasons, with sources as links: collectors → `https://docs.oracle.com/en/java/javase/25/gctuning/available-collectors.html`; native → `https://www.graalvm.org/latest/reference-manual/native-image/optimizations-and-performance/MemoryManagement/`; CPUs → `https://github.com/openjdk/jdk/blob/jdk-25-ga/src/hotspot/os/linux/cgroupUtil_linux.cpp`.

| Reason | PT | EN |
| --- | --- | --- |
| heap, no measurement or not enough memory | O que sobra da memória depois da reserva. | What is left of the memory after the reserve. |
| heap, measured | {factor} vezes o heap vivo, para o GC ter folga, até o que cabe na memória (mínimo de 64 MiB). | {factor} times the live heap, so the GC has headroom, up to what fits in memory (minimum of 64 MiB). |
| reserve, no measurement | Espaço para metaspace, código compilado, pilhas e buffers. | Room for metaspace, compiled code, stacks and buffers. |
| reserve, measured | O pico que você mediu mais 20%. | The peak you measured plus 20%. |
| limit | Heap mais reserva, arredondado para cima. Acima disso, o sistema encerra o processo (no Kubernetes, OOMKilled). | Heap plus reserve, rounded up. Above it, the system kills the process (on Kubernetes, OOMKilled). |
| cpus | A JVM arredonda a cota de CPU para cima, no mínimo 1, e dimensiona GC e JIT por ela. | The JVM rounds the CPU quota up, to at least 1, and sizes GC and JIT from it. |
| processors | Sem limite, a JVM contaria todos os núcleos da máquina: no Kubernetes ela ignora o requests.cpu. | With no limit, the JVM would count every core of the machine: on Kubernetes it ignores requests.cpu. |
| oom | Encerra a JVM no primeiro OutOfMemoryError, para que o Kubernetes ou o systemd a reinicie. | Ends the JVM at the first OutOfMemoryError, so that Kubernetes or systemd restarts it. |
| collector native | O padrão da native image é o Serial GC. | Native image uses Serial GC by default. |
| collector one-cpu | Com um processador só, o guia indica o Serial. | On a single processor, the guide points to Serial. |
| collector footprint | O Serial é o que menos gasta com estruturas próprias e threads. | Serial spends the least on its own structures and threads. |
| collector throughput | Para desempenho máximo, aceitando pausas longas, o guia indica o Parallel. | For peak performance, accepting long pauses, the guide points to Parallel. |
| collector latency-zgc | Quando o tempo de resposta é prioridade alta, o guia indica o ZGC. | When response time is a high priority, the guide points to ZGC. |
| collector latency-g1 | Com heap menor que 2 GiB preferimos o G1: o ZGC precisa de folga para coletar enquanto a app roda. | With a heap under 2 GiB we prefer G1: ZGC needs headroom to collect while the app runs. |
| collector balanced | O G1 busca pausas curtas sem abrir mão de muita vazão. | G1 aims for short pauses without giving up much throughput. |

- [ ] **Step 1: Write failing tests** in `configForm.test.ts`: the default text gives `DEFAULT_INPUT`; `1,5` and `1.5` → 1.5; `0.3` → `step`; `''`, `-1`, `1e3`, `abc` → `number` for CPU and memory; memory `2.048` → `number`; memory 256 → `range` on JVM, valid on native; 65537 → `range`; empty measurements → null; any error → `input: null`. Round trip `parseForm(formQuery(i, 'pt'))` for a non-default input; `formQuery` of an input with measurements contains neither them nor their digits; `live=200` in a URL leaves `liveMb: ''`; `cpu=abc&mem=9&priority=x` gives the defaults.
- [ ] **Step 2:** Run it — FAIL. Implement `form.ts`. Run — PASS.
- [ ] **Step 3: Write failing tests** in `configPage.test.ts`: the default summary shows 1536, 512 and 2048; typing memory `''` removes every `config-file` and marks the field `aria-invalid`; app native with 256 is valid, and back on JVM shows the error; `live-too-big` shows 768 and no file; the Helm tab shows two files, and stays selected after a memory change; `collector-set` is absent on the systemd tab; copy writes the exact file text; EN and PT each show their note; each reason has an origin label.
- [ ] **Step 4:** Run it — FAIL. Implement the page, entry and strings. Run — PASS.
- [ ] **Step 5:** `npx vitest run --maxWorkers=3`, `npm run check`, `npm run build` (`dist/config.html` exists, and `dist/wc/jvm-visualizer.js` does not contain `JAVA_TOOL_OPTIONS`).
- [ ] **Step 6:** Commit `feat: configuration generator page`.

---

### Task 4: Links, docs and e2e

**Files:**
- Create: `src/config/links.ts`, `tests/unit/configLinks.test.ts`, `tests/e2e/config.spec.ts`
- Modify: `src/ui/config/ConfigPage.svelte`, `src/ui/config/ResultView.svelte`, `src/config/strings.ts`, `src/ui/Toolbar.svelte`, `src/ui/App.svelte`, `src/ui/Icon.svelte` (only if no icon fits), `src/i18n/strings.ts`, `README.md`

**Interfaces:**
- Consumes: `toQuery`, `parseConfig`, `DEFAULT_PARAMS` from `src/embed/params.ts`; `formQuery`.
- Produces:

```ts
/** Query for the visualizer, closest to this plan. `approx`: the simulated machine has another memory size than the limit. */
export function simulationQuery(i: ConfigInput, p: ConfigPlan, lang: Lang): { query: string; ramGb: RamGb; approx: boolean };
```

**Rules:**
- Simulation: `mode=compare`, `lanes` and `lane` only `traditional` (JVM) or `native`; `cores` = `cpus`; `cpuLimit` = `cpu` only with a limit; `gc` = the collector on JVM, `default` on native; `ram` = the closest of 1, 2, 4, 8, 16 to `limitMb / 1024`, the smaller on a tie. Everything else default.
- The button "Ver na simulação" / "See in the simulation" links to `index.html?…`, with this note under it. PT: "A simulação usa {ram} GB e heap de 25% da memória; os números dela são ilustrativos." EN: "The simulation uses {ram} GB and a heap of 25% of the memory; its numbers are illustrative." When `approx`, it starts with "Aproximação: " / "Approximation: ".
- "Copiar link" / "Copy link" copies this page's URL with `formQuery`. Under it: "Leva recursos e preferências. Suas medições ficam de fora." / "Carries resources and preferences. Your measurements stay out."
- The header links to `index.html?lang=…`, "Abrir o visualizador" / "Open the visualizer".
- `Toolbar` gains an optional prop `configHref`; `App` passes `config.html?lang={lang}` only when `embed` is false. Text: "Gerar configuração" / "Generate config".
- README in Portuguese: a "Gerador de configuração" section with the address, what it takes and gives, the URL keys, the iframe example, the origins of the values, and a line saying that the files were not run on a real cluster, Helm or systemd. One sentence in the English section.

- [ ] **Step 1: Write failing tests** in `configLinks.test.ts`: the default gives `parseConfig` params `cores: 2, containerCpuLimit: 2, gc: 'g1', ramGb: 2` and `approx: false`; limit 896 → 1 GB, approx; 3072 → 2 GB, approx; 65536 → 16; native → lane `native`, gc `default`. In `shell.test.ts`: the full app shows the link with the current language; with `embed: true` it does not.
- [ ] **Step 2:** Run — FAIL. Implement. Run — PASS.
- [ ] **Step 3: Write `config.spec.ts`:** at 360 px, on each tab, with measurements open and errors shown, `scrollWidth <= clientWidth`; the default Kubernetes file shows `-Xmx1536m`; copying works (grant clipboard permissions); after typing 200 and 220 the link copied has neither number and the summary shows 608 and 896; "Ver na simulação" opens the visualizer with G1 selected and no console error; no request leaves the origin while typing; in an iframe the host receives `jvm-visualizer:height`.
- [ ] **Step 4:** README. Then all of: `npx vitest run --maxWorkers=3`, `npm run check`, `npm run build`, `npm run test:e2e` — PASS. A new e2e test that passes at once must be shown to fail with what it guards broken.
- [ ] **Step 5:** Commit `feat: config generator links, docs and e2e`.

---

## Before the final review

- Run a real JDK 25 with the options of every collector, with and without `ActiveProcessorCount`: `java <options> -version` exits 0 each time, and `-XX:+PrintFlagsFinal` shows the heap and the collector asked for.
- Browser: PT and EN at 1280 and 375 px; the default; measurements 200 / 220; refusal; native 128; latency with 4096; no CPU limit; keyboard only through the form and the tabs.
- If Docker is running and the user agrees to the image download, run the generated options in a container with the generated limits, and check the CPUs and heap the JVM sees. Otherwise the README line stays.
