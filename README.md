# Java Visualizer — o que a JVM faz antes e depois do `main`

Visualizador didático e embutível do caminho de uma aplicação Java: `javac`, annotation
processing, carga de classes, memória, interpretador, JIT (C1/C2) e CPU, comparando três pistas —
framework tradicional (reflection em runtime), Quarkus em modo JVM e executável nativo.
Os números são **ilustrativos, não benchmark** (modelo: JDK 25).

*English below.*

## Rodar localmente

Requer Node 22+.

```sh
npm ci
npm run dev          # app em http://localhost:5173 (embed em /embed.html)
npm test             # testes unitários (vitest)
npm run check        # svelte-check / TypeScript
npm run build        # dist/ (app + embed) e dist/wc/jvm-visualizer.js (web component)
npx playwright install chromium   # uma vez
npx playwright test  # ponta a ponta contra o build (sobe `vite preview` sozinho)
```

O deploy no GitHub Pages é feito por `.github/workflows/pages.yml` a cada push na `main`
(Settings → Pages → Source: *GitHub Actions*).

## Embutir

Troque `https://SEU-SITE/` pelo endereço publicado. O botão **Compartilhar** do app gera os
trechos abaixo já com a visão atual.

### `<iframe>`

```html
<iframe src="https://SEU-SITE/embed.html?zoom=engine&lang=pt" style="width:100%;border:0" loading="lazy"></iframe>
<script>
addEventListener('message', function (e) {
  if (!e.data || e.data.type !== 'jvm-visualizer:height') return;
  if (typeof e.data.height !== 'number' || !isFinite(e.data.height) || e.data.height <= 0) return;
  var f = document.querySelectorAll('iframe');
  for (var i = 0; i < f.length; i++) if (f[i].contentWindow === e.source) f[i].style.height = e.data.height + 'px';
});
</script>
```

O embed envia `{ type: 'jvm-visualizer:height', height }` ao pai sempre que muda de altura; o
script acima ajusta o iframe. Com `autoplay=1`, a animação só começa quando o iframe fica visível
na tela, e nunca com `prefers-reduced-motion: reduce`.

### Web component

```html
<script type="module" src="https://SEU-SITE/wc/jvm-visualizer.js"></script>
<jvm-visualizer zoom="engine" lang="pt"></jvm-visualizer>
```

Os atributos são os mesmos parâmetros da URL (maiúsculas/minúsculas tanto faz: `cpuLimit` ou
`cpulimit`). Cada elemento tem seu próprio estado e relógio, dentro de um Shadow DOM com estilos
próprios; vários na mesma página não interferem entre si. Mudar um atributo redesenha o elemento.

### Parâmetros

| Parâmetro | Valores | Padrão | Efeito |
| --- | --- | --- | --- |
| `scenario` | `orders` | `orders` | Cenário (programa Java de exemplo) |
| `mode` | `compare`, `map`, `timeline` | `compare` | Comparar pistas, mapa de uma pista ou [linha do tempo](#linha-do-tempo) de uma pista |
| `lanes` | lista de `traditional`, `traditional-aot`, `quarkus-jvm`, `native` | `traditional`, `quarkus-jvm`, `native` | Pistas exibidas no modo comparar |
| `lane` | `traditional`, `traditional-aot`, `quarkus-jvm`, `native` | `quarkus-jvm` | Pista do mapa e da linha do tempo |
| `zoom` | `source`, `javac`, `classloading`, `memory`, `engine`, `cpu`, `augmentation`, `native-image`, `aot-cache` | nenhum | Bloco do mapa aberto em detalhe |
| `win` | `2`, `10`, `30` | `10` | Janela da linha do tempo, em segundos de execução |
| `rec` | `all`, `default`, `profile` | `all` | Linha do tempo: o que o JFR gravaria. O que ficaria de fora vira um contorno |
| `ev` | número do evento na lista da pista (a partir de 0) | nenhum | Linha do tempo: o evento clicado. Só vale se esse evento começa no instante `t`; o **Compartilhar** escreve sozinho |
| `t` | segundos (≥ 0) | `0` | Instante inicial da animação |
| `autoplay` | `1` | desligado | Toca sozinho ao ficar visível |
| `speed` | `0.25`, `0.5`, `1`, `2`, `4` | `1` | Velocidade |
| `lang` | `pt`, `en` | idioma do navegador | Idioma |
| `cores` | 1–256 | `4` | Núcleos da máquina |
| `cpuLimit` | número > 0 | sem limite | Limite de CPU do contêiner |
| `gc` | `default`, `serial`, `parallel`, `g1`, `zgc` | `default` | Coletor de lixo (`default` = ergonomia da JVM) |
| `ram` | `1`, `2`, `4`, `8`, `16` | `2` | Memória (GB) da máquina ou do contêiner |
| `beans` | 1–2000 | `50` | Quantidade de beans |
| `load` | 1–100000 | `1000` | Requisições por segundo |
| `threads` | `platform`, `virtual` | `platform` | Threads da aplicação: pool de 200 threads de plataforma ou threads virtuais |
| `io` | 0–1000 | `0` | Espera por requisição (E/S), em ms |
| `tiered` | `0` | ligado | `0` = `-XX:-TieredCompilation` |
| `stopAt` | `1` | `4` | `1` = `-XX:TieredStopAtLevel=1` |
| `types` | `1`, `2`, `3` | `2` | Tipos de item nos pedidos: o 2º chega aos 40 s de execução e o 3º aos 80 s |
| `inline` | `0` | ligado | `0` = `-XX:-Inline` |
| `aotCache` | `accepted`, `rejected` | `accepted` | `rejected` = o cache AOT do treino não vale na execução (pista `traditional-aot`) |

Valores inválidos são ignorados (cai no padrão).

### Linha do tempo

`mode=timeline` põe no mesmo eixo, para uma pista por vez, os safepoints, o GC, as compilações do
C1 e do C2, os deopts e as cargas de classe (na native, só safepoints e GC). Cada evento tem o nome
que o JDK Flight Recorder (JFR) usa, e clicar nele abre o detalhe e o atalho para o mapa. Exemplo,
no deopt dos 40 s de execução:
<https://iwakoshi.github.io/java_visualizer/embed.html?mode=timeline&lane=traditional&t=21.6&lang=pt>.
O link do **Compartilhar** leva também `ev`, o evento clicado: vários podem começar no mesmo
instante, e só o `t` não diz qual era.

Uma gravação não mostra tudo. Com `rec=default` ou `rec=profile` valem os limites do JDK 25:

| Evento | `default` | `profile` |
| --- | --- | --- |
| `jdk.GCPhasePause` | grava, 0 ms | grava, 0 ms |
| `jdk.GCPhaseConcurrent` | grava, 0 ms | grava, 0 ms |
| `jdk.ZAllocationStall` | grava, 0 ms | grava, 0 ms |
| `jdk.Deoptimization` | grava, sem duração | grava, sem duração |
| `jdk.Compilation` | só ≥ 1000 ms | só ≥ 100 ms |
| `jdk.SafepointBegin` (mede só a chegada das threads, não a parada inteira) | só ≥ 10 ms | grava, 0 ms |
| `jdk.ClassLoad` | desligado | desligado |
| `jdk.CompilerInlining` | desligado | desligado |

Fonte: [`default.jfc`](https://github.com/openjdk/jdk/blob/jdk-25-ga/src/jdk.jfr/share/conf/jfr/default.jfc)
e [`profile.jfc`](https://github.com/openjdk/jdk/blob/jdk-25-ga/src/jdk.jfr/share/conf/jfr/profile.jfc)
(tag `jdk-25-ga`). Os valores da linha do tempo são **ilustrativos**: ela não é uma gravação real
nem lê ou gera arquivos `.jfr`.

## Gerador de configuração

<https://iwakoshi.github.io/java_visualizer/config.html> transforma os recursos de uma app em um
**ponto de partida explicado, não benchmark**, para o JDK 25 ou um executável native. Nada da
simulação (vazão, pausas) entra na conta.

- **Entrada:** tipo de app, CPU, se a CPU tem limite, memória, prioridade e se há muita espera por
  banco ou rede. Opcionais: o heap vivo depois de um GC completo e o pico de memória fora do heap.
- **Saída:** heap, reserva, limite, avisos, o motivo de cada valor e os arquivos para Kubernetes,
  Helm e systemd, para copiar.
- **Links:** **Ver na simulação** e **Abrir o visualizador** abrem o visualizador numa aba nova. A
  simulação usa a memória mais próxima entre 1, 2, 4, 8 e 16 GB e heap de 25%: é uma aproximação.
  No visualizador completo (não no embed), **Gerar configuração** leva ao gerador.

Tudo é calculado no navegador. As medições ficam nele: não vão para o **Copiar link**, para o
endereço da página, para armazenamento nem para requisições.

### Parâmetros do gerador

| Parâmetro | Valores | Padrão |
| --- | --- | --- |
| `app` | `jvm`, `native` | `jvm` |
| `cpu` | 0,25 a 64, de 0,25 em 0,25 (`0.5` na URL) | `2` |
| `limitCpu` | `0` = sem limite de CPU | com limite |
| `mem` | memória em MiB: 512 a 65536 na JVM, 128 a 65536 na native | `2048` |
| `priority` | `balanced`, `throughput`, `latency`, `footprint` | `balanced` |
| `waits` | `1` = muita espera por banco ou rede | não |
| `lang` | `pt`, `en` | idioma do navegador |

Valores inválidos caem no padrão. Não há parâmetro para as medições.

### Num post

```html
<iframe src="https://iwakoshi.github.io/java_visualizer/config.html?app=jvm&mem=1024&lang=pt" style="width:100%;border:0" loading="lazy" allow="clipboard-write"></iframe>
```

A página envia a mesma mensagem `jvm-visualizer:height` do embed; use o [script acima](#iframe)
para ajustar a altura. Sem permissão para a área de transferência, o botão de copiar deixa o texto
selecionado.

### De onde vêm os valores

Cada valor aparece na página com a sua origem:

- **regra da JVM:** como o JDK 25 conta as CPUs pela cota;
- **medição sua:** o que sai do heap vivo e da memória fora do heap que você informou;
- **guia oficial:** a escolha do coletor segundo o guia da Oracle (e o padrão da native image), menos
  em três casos, que são recomendação nossa: pouca memória, latência com heap menor que 2 GiB e
  latência com uma CPU só;
- **recomendação nossa:** fatores e folgas, como a reserva fora do heap. Sem medição, ela é de pelo
  menos 256 MiB na JVM e 64 MiB na native; com a sua medição, o piso é 128 MiB na JVM e 64 MiB na
  native.

Os arquivos gerados foram executados com uma app mínima, na JVM (JDK 25) e como executável native: num
cluster Kubernetes 1.37 local (kind), num chart do `helm create` (Helm 4.3) e no systemd 257. A app
subiu com o heap, o coletor e as CPUs pedidos e, na JVM, reiniciou quando o heap acabou. Não houve
teste sob carga nem num cluster de produção: confira os arquivos e teste a sua app antes de usar.

## Regenerar o conteúdo

O código Java, o bytecode e os artefatos exibidos vêm de um projeto Quarkus real em
`content-src/`; veja [`content-src/README.md`](content-src/README.md)
(`node content-src/scripts/extract.mjs`).

## Licença

Copyright 2026 Fabio Iwakoshi. Distribuído sob a [Apache License 2.0](LICENSE).

---

## English

A didactic, embeddable visualizer of what a Java application goes through: `javac`, annotation
processing, class loading, memory, interpreter, JIT (C1/C2) and CPU, comparing three lanes —
traditional framework (runtime reflection), Quarkus in JVM mode and a native executable.
Numbers are **illustrative values, not a benchmark** (model: JDK 25). The UI is available in
Portuguese and English (`lang=pt|en`). A third mode, `mode=timeline`, puts one lane's safepoints,
GC, compilations, deopts and class loads on one axis, named as JDK Flight Recorder names them; it is
not a real recording.

**Run:** `npm ci`, then `npm run dev`; `npm test` (unit), `npm run build` (writes `dist/` and
`dist/wc/jvm-visualizer.js`), `npx playwright install chromium` once and `npx playwright test`
(end-to-end, against the build). GitHub Pages deploys from `.github/workflows/pages.yml` on
every push to `main` (Settings → Pages → Source: *GitHub Actions*).

**Embed** with the `<iframe>` or the `<jvm-visualizer>` web component shown above (the app's
**Share** button generates both for the current view). The iframe posts
`{ type: 'jvm-visualizer:height', height }` to its parent so the host can resize it. Autoplay
starts only once the embed is visible, and never under `prefers-reduced-motion: reduce`.
Web-component attributes are the URL parameters in the table above (any case); each element has
its own state and clock in a styled Shadow DOM.

**Configuration generator:** [`config.html`](https://iwakoshi.github.io/java_visualizer/config.html)
turns an app's resources, priority and optional measurements into explained Kubernetes, Helm and
systemd files (a starting point, not run on a real cluster, Helm or systemd; see the Portuguese
section above).

**Regenerating content:** see [`content-src/README.md`](content-src/README.md).

**License:** Copyright 2026 Fabio Iwakoshi. Licensed under the [Apache License 2.0](LICENSE).
