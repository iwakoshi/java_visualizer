# Java Visualizer — Design

Data: 2026-12-08 · Status: aguardando aprovação

## 1. Intenção e o porquê

Um visualizador **didático e animado das entranhas da JVM**, para alunos e para leitores de posts de blog. Ele mostra o ciclo de vida de um programa Java — do código-fonte até a CPU — e deixa o aluno experimentar ajustes (núcleos, heap, GC, threads) vendo o efeito na hora.

Publicado no **GitHub Pages** e **embutível** em outros sites (posts, material de aula).

**Primeiro uso concreto (define a v1):** um post sobre **compilação em Java**:

1. Java compila duas vezes: `javac` antes de rodar (com annotation processors) e JIT durante a execução (interpretador → C1 → C2).
2. Por que a aplicação fica mais rápida com o tempo (warm-up do JIT).
3. Por que o Quarkus ficou famoso ao **mover trabalho do tempo de execução para o tempo de build** (build-time augmentation), e o extremo disso: native image (AOT).

## 2. Objetivos, não-objetivos, anti-objetivos

**Objetivos**
- Tornar visível *onde* e *quando* cada trabalho acontece (build vs startup vs execução aquecida).
- Animação controlável: play, pausa, passo a passo, velocidade, voltar no tempo.
- Zoom: visão geral da JVM inteira → detalhe de uma área, com a animação continuando dentro.
- Embed configurável por URL, para o post abrir no ponto exato que o texto explica.
- Mostrar as **flags da JVM** de cada área e **como elas são derivadas** (ex.: dos núcleos).

**Não-objetivos**
- Executar Java de verdade ou interpretar código escrito pelo aluno. O código é exibido, não editado.
- Ser benchmark. Números são **ilustrativos** e a tela diz isso.
- Fidelidade ciclo a ciclo à HotSpot. Fiel nos conceitos e nas regras de flags; simplificado no resto.
- Na v1: o **gerador de configuração** (Helm / Kubernetes / bare metal). É um produto posterior que reaproveita o modelo de flags (ver §9).

**Anti-objetivos** (falha mesmo se "funcionar")
- Pesado demais para um post: embed lento, travando a rolagem do leitor.
- Visual bonito mas que ensina errado (ex.: sugerir que native é sempre mais rápido no pico).
- Comparar com frameworks pelo nome. A pista tradicional é **genérica** ("Framework tradicional — reflection em runtime"); frameworks mudam (o Spring AOT já move trabalho para o build) e o texto do post pode comentar isso.

## 3. Restrições

- Hospedagem estática (GitHub Pages): sem backend, sem JVM no servidor.
- Precisa funcionar dentro de `<iframe>` em sites de terceiros e em larguras de ~360px a tela cheia.
- Alunos em máquinas modestas: animação fluida com algumas centenas de elementos.

## 3.1 Referência (prior art)

O usuário apontou o **JS Visualizer** (jsvisualizer.bytefront.dev) como "mais ou menos o que eu quero, para Java". O que adotamos dele:
- Código à esquerda com a linha em execução destacada; painéis nomeados à direita, **cada um com cor, ícone e contador** no título (ex.: "Code cache · 3", "Threads JIT · 2").
- Barra superior: **Exemplos** (= cenários), **Run / Pause / Step / Reset**, **velocidade** por slider, **View** (ligar/desligar painéis), **compartilhar** (= gerar embed/link do estado atual).
- **Explicação passo a passo** opcional, com link para a fonte oficial (JLS/JVMS, JEPs, docs Quarkus/GraalVM) em cada evento.
- **Tour guiado** na primeira visita e tela de boas-vindas explicando cada painel.
- Estética: fundo escuro, painéis com borda colorida por tipo de trabalho.

O que é diferente aqui, de propósito: lá o usuário escreve JS livremente (o navegador executa JS de verdade); aqui os cenários são prontos com ajustes (§4). E aqui há **zoom em níveis** e **modo comparação**, que lá não existem.

## 4. Abordagens consideradas

| Abordagem | Troca | Decisão |
|---|---|---|
| **Svelte + TypeScript + SVG** | Bundle pequeno, transições e zoom em SVG simples, gera também web component. Framework menos conhecido para contribuidores. | **Escolhida** |
| React + Framer Motion / React Flow | Ecossistema mais conhecido; bundle 3–4× maior, React Flow briga com o zoom customizado. | Descartada |
| TypeScript puro + SVG/Canvas | Menor bundle; estado, componentes e transições de 6 áreas com zoom escritos à mão viram emaranhado. | Descartada |
| Canvas/WebGL (PixiJS) | Performance desnecessária para centenas de elementos; piora texto nítido, código e acessibilidade. | Descartada cedo |
| JVM real no navegador (CheerpJ etc.) | Roda Java de verdade, mas não expõe GC/JIT/threads para animar; pesado para embed. | Descartada (decisão do usuário: simulação didática) |

Dentro dos cenários, também decidido pelo usuário: **híbrido** — cenários prontos (código fixo, escrito pelo autor) com **ajustes** que o aluno manipula. Descartados: só cenários fixos (pouco interativo) e interpretador de um subconjunto de Java (caro e frágil).

## 5. Arquitetura

```
cenário (dados) + parâmetros ──► MOTOR DE SIMULAÇÃO ──► linha do tempo de eventos ──► RENDERIZAÇÃO (Svelte/SVG)
                                   (TS puro, determinístico)        (imutável)                ▲
                                                                                            relógio de reprodução
                                                                                      (play/pausa/passo/velocidade/scrub)
```

- **Motor**: função pura `simulate(cenário, parâmetros) → Timeline`. Sem DOM, sem aleatoriedade não semeada. Mesma entrada → mesma saída. Testável isoladamente.
- **Timeline**: lista ordenada de eventos com tempo simulado (ex.: `ClassLoaded`, `AnnotationProcessed`, `BytecodeEmitted`, `MethodInvoked`, `TierTransition`, `Inlined`, `Deoptimized`, `ThreadScheduled`, `ReflectionScan`, `AugmentationGenerated`). O estado em qualquer instante `t` é derivado dos eventos até `t` — isso dá "voltar no tempo" e passo a passo de graça.
- **Relógio de reprodução**: mapeia tempo real → tempo simulado com velocidade ajustável; escala não-linear permitida (build e startup ocupam mais tela do que minutos de execução aquecida).
- **Renderização**: componentes Svelte desenhando SVG a partir do estado em `t`. Nunca guardam estado próprio de simulação.
- **Modelo de flags**: módulo separado `flags(parâmetros) → [{flag, valor, regra, explicação}]` com as regras ergonômicas da HotSpot (ex.: `ParallelGCThreads`, `ConcGCThreads`, `CICompilerCount`, `ActiveProcessorCount` em container, tamanho do common pool). Reaproveitado pelo gerador de configuração futuro.

## 6. O que o usuário vê

### 6.1 Layout responsivo (decisão do usuário: opção C)
- **≥ 900px**: tudo visível — controles/ajustes e flags à esquerda, mapa/painéis à direita.
- **< 900px**: abas (um foco por vez), controles fixos no topo.

Barra de controle sempre presente: ▶ ⏸ ⏭ passo · velocidade · scrub da linha do tempo · seletor de cenário · seletor de modo (Mapa / Comparação).

### 6.2 Mapa da JVM com zoom
**Nível 1 — visão geral**: seis blocos animando em miniatura e sincronizados:

1. **Código-fonte** — linha em execução destacada.
2. **javac → bytecode** — inclui annotation processors.
3. **Class loading** — bootstrap / platform / app; load → verify → link → init.
4. **Memória** — Metaspace, stacks por thread, heap.
5. **Execution engine** — interpretador, contadores, C1/C2, code cache.
6. **CPU / núcleos** — threads (app, GC, compilador JIT) agendadas em núcleos.

**Nível 2 — zoom**: clicar num bloco o expande; a animação continua dentro. Breadcrumb (`JVM › Execution engine`) para voltar. Transição animada de zoom (não troca seca de tela).

Detalhe exigido na v1 nos zooms:
- **(2) javac**: parse → annotation processing em **rodadas** (um processor de exemplo gera getters/setters a partir de uma anotação; o código gerado aparece e entra na compilação) → bytecode. Linha de código ↔ instruções de bytecode destacadas juntas.
- **(3) class loading**: hierarquia de loaders, ordem de carregamento, e o custo de **scan de classpath + reflection** na pista tradicional.
- **(5) execution engine**: contadores de invocação crescendo, thresholds, tiered compilation (tier 0 → 3 → 4), inlining, escape analysis, **deoptimização** (ex.: call site que vira polimórfico), ocupação do code cache.
- **(6) núcleos**: threads do compilador JIT competindo com threads da app; mudar o nº de núcleos recalcula `CICompilerCount` e mostra a regra.

Na v1, **(4) memória** e o GC aparecem só no nível 1 (miniatura, ilustrativa). Zoom completo de heap/GC, troca de GC e annotation processors adicionais ficam para fases seguintes (§9).

### 6.3 Modo Comparação (peça central da v1)
O mesmo programa em **três pistas sincronizadas**, numa régua de tempo que **começa no build**:

| Pista | Build | Execução |
|---|---|---|
| Framework tradicional (reflection em runtime) | javac + AP | scan classpath → reflection → monta DI → interpretado → C1 → C2 → aquecido |
| Quarkus (modo JVM) | javac + AP + **augmentation** | interpretado → C1 → C2 → aquecido (startup curto) |
| Quarkus native (GraalVM AOT) | javac + AP + augmentation + **native-image** | já é código de máquina: sem warm-up, pico menor sem PGO |

Abaixo, gráfico **requisições/s ao longo do tempo** (uma curva por pista) e marcadores de "pronto para receber tráfego". Legenda "valores ilustrativos, não benchmark".

Clicar em um segmento faz zoom no bloco correspondente do mapa, **daquela pista** (ex.: "C1/C2" da pista Quarkus → execution engine; "augmentation" → mostra o que foi gerado no build: wiring de DI, config, proxies em bytecode).

O aluno pode ligar/desligar pistas e mudar ajustes (núcleos, nº de classes/beans) — mais classes alarga o scan da pista tradicional e o augmentation do Quarkus.

**Mapa × pistas** *(decisão minha)*: o modo Mapa tem um **seletor de pista** (tradicional / Quarkus JVM / native). Todo zoom abre para qualquer pista; quando o trabalho não acontece em runtime naquela pista, o zoom mostra uma **variante "isso foi para o build"** com link para a visão de build (ex.: execution engine do native → "sem interpretador nem JIT: código de máquina gerado pelo native-image"). Além dos 6 blocos, a v1 tem duas **visões de build** próprias: **Augmentation** (o que o Quarkus gerou: wiring de DI, config, proxies em bytecode) e **native-image** (análise de alcançabilidade, inicialização em build time, geração de código de máquina).

### 6.4 Ajustes e flags
Ajustes da v1: **núcleos de CPU** (inclusive "limite de CPU do container" vs núcleos da máquina), **nº de classes/beans** da aplicação, **carga** (requisições/s), **flags de JIT** relevantes (ex.: `TieredCompilation` on/off, `TieredStopAtLevel=1`).

Painel **Flags efetivas**: lista as flags que governam a área em foco, com valor, se é padrão/derivada/explícita, e a regra em linguagem simples.

### 6.5 Regras do modelo que o gráfico deve sempre ensinar (aprovadas pelo usuário)
- **Menos núcleos → warm-up mais lento**: threads do compilador JIT disputam CPU com as da app.
- **Mais carga → thresholds atingidos antes** → warm-up mais curto em tempo de relógio.
- **`TieredStopAtLevel=1`** (só C1): aquece mais rápido, **pico menor**.
- **Flags de JIT não afetam a pista native.**
- **Native**: pico **~15–25% abaixo** do JIT aquecido; as curvas **sempre se cruzam** — native ganha no começo, JIT ganha depois de aquecido.
- Tradicional vs Quarkus JVM: **mesmo pico** (mesmo JIT); diferença está no startup e no tempo até ficar pronto. Mais classes/beans alarga o startup da tradicional e o build do Quarkus.

Essas regras viram testes do motor (formato da curva, não números exatos).

## 7. Cenários

Cenário = arquivo de dados versionado no repo, escrito pelo autor:
- código Java exibido (fonte), bytecode correspondente (pré-gerado com `javap` e colado/curado), mapeamento linha ↔ instruções;
- classes, anotações e beans do programa;
- perfil de carga (quais métodos são quentes, quando um call site vira polimórfico);
- textos explicativos curtos por evento importante (aparecem como legenda na animação).

**v1 tem um cenário**: um pequeno serviço de pedidos (`OrderService` com DI por anotação, um método quente de cálculo de total, uma anotação processada por AP), usado nas três pistas.

**Quem escreve o conteúdo: Claude** (decisão do usuário). Por isso o plano inclui um **projeto Java/Quarkus real** em `content-src/` (fora do bundle) para gerar e conferir o material:
- compilar com JDK 25 e extrair o bytecode com `javap -c`; mapear linha ↔ instruções a partir da `LineNumberTable`;
- um annotation processor de exemplo real, para mostrar o código que ele gera;
- build Quarkus para inspecionar o que o augmentation gera (classes geradas em `target/quarkus-app`);
- observar o JIT com `-XX:+PrintCompilation` (e opcionalmente `-Xlog:jit*`) para que a ordem de tier transitions e deopt no cenário seja plausível.
O usuário revisa a precisão técnica antes da publicação.

## 7.1 Idiomas

Interface, legendas, explicações e regras de flags em **português e inglês** desde o início: textos em campos localizados (`{ pt, en }`) nos dados de cenário e de flags; parâmetro `lang=pt|en` no embed; padrão pelo idioma do navegador. Código Java, bytecode e nomes de flags não são traduzidos.

## 8. Embed

- Página `embed.html` configurada por query string, por exemplo:
  `…/embed.html?scenario=orders&mode=compare&lanes=traditional,quarkus-jvm&zoom=jit&t=12&autoplay=0`
- Também publicado como **web component** `<jvm-visualizer scenario="orders" mode="compare">` para quem prefere script.
- No iframe: avisa a altura ao site pai via `postMessage` (auto-resize); não captura a rolagem da página; não inicia animação até ficar visível (IntersectionObserver); respeita `prefers-reduced-motion` (abre pausado).
- Gerador de snippet: na versão tela cheia, um botão "Embutir este estado" gera o `<iframe>` com os parâmetros atuais.

## 9. Fases

1. **v1 — Compilação** (este documento): mapa com 6 blocos no nível 1; zooms 1, 2, 3, 5, 6; modo comparação com 3 pistas; ajustes e flags de JIT/núcleos; embed; um cenário.
2. **Memória e GC**: zoom do bloco 4; troca de GC (Serial, Parallel, G1, ZGC) com visual próprio de cada heap; pausas STW nas linhas do tempo das threads; flags de GC derivadas de núcleos/heap.
3. **Threads e núcleos a fundo**: mais threads que núcleos, fila de execução, troca de contexto, pools, container vs máquina.
4. **Gerador de configuração** (produto separado, mesmo modelo de flags): entrada de recursos/carga → flags recomendadas e saídas para Helm values, manifest Kubernetes e bare metal.

## 10. Deixado para quem construir

- Estrutura de pastas, nomes, formato exato dos arquivos de cenário (JSON ou TS tipado).
- Biblioteca de transições/zoom em SVG (nativas do Svelte ou pequena lib), desde que o bundle do embed continue pequeno.
- Paleta e tipografia: seguir o tom dos mockups em [`mockups/`](mockups/) (`layout.html`, `jvm-map.html`, `compare.html`): escuro, monoespaçada para código, cor por tipo de trabalho.
- Pipeline de deploy no GitHub Pages (GitHub Actions).
- Testes: motor de simulação e modelo de flags com testes unitários (determinismo, regras de flags conferidas contra a documentação da HotSpot); um teste de ponta a ponta do embed.

## 11. Decisões tomadas por mim (Claude), sem confirmação explícita

- Svelte + TypeScript + SVG (o usuário aprovou a opção, a stack é minha recomendação).
- Arquitetura motor puro → timeline → render.
- Números ilustrativos com aviso na tela.
- Embed por query string + web component + `postMessage` de altura.
- Cenário único da v1 (serviço de pedidos) e os ajustes listados em §6.4.
- Heap/GC e troca de GC fora da v1.
- Seletor de pista no Mapa, variantes "foi para o build" e as visões Augmentation / native-image (§6.3).
- Versões-alvo do modelo: **JDK 25 (LTS)**, **Quarkus 3.x atual**, **GraalVM Community** (sem PGO, que é só Enterprise). A versão aparece na tela ("modelo: JDK 25").
