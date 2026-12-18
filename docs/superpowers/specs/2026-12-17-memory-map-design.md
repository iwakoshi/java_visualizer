# Mapa de memória (zoom no bloco Memória) — Design

Data: 2026-12-17 · Status: aprovado

Complementa o design da v1 (`2026-12-08-java-visualizer-design.md`) e o da pista AOT cache (`2026-12-17-aot-cache-lane-design.md`). Tudo que este documento não muda continua valendo de lá: números ilustrativos, PT/EN, embed, regras de §6.5.

## 1. Intenção e o porquê

O visualizador já mostra classes sendo carregadas, métodos sendo compilados e threads disputando núcleos. Falta mostrar **onde cada uma dessas coisas passa a morar**. O bloco Memória é hoje o único do mapa sem zoom: uma miniatura com a contagem de classes, as threads e um heap fixo marcado como "ilustrativo".

Esta fase dá ao bloco um zoom com as quatro áreas da JVM: metaspace, code cache, pilhas das threads e heap. Cada área se move com a simulação. Ela também prepara a fase seguinte do roteiro, o GC, que vai trocar o modelo simples do heap pelo de cada coletor.

Leitura de Claude, não confirmada pelo usuário: o objetivo é o leitor ligar cada evento que já vê no mapa a um lugar na memória, e chegar à fase de GC já sabendo o que é eden, survivor e old.

## 2. Objetivos, não-objetivos, anti-objetivos

**Objetivos**
- O bloco Memória vira zoomável (`zoom=memory`), com quatro faixas: **Metaspace**, **Code cache**, **Pilhas das threads**, **Heap**.
- **Metaspace** cresce a cada classe carregada, com as classes da app destacadas.
- **Code cache** com os três segmentos do JDK 25. Cada método compilado entra no segmento certo, e a versão do C1 é marcada como descartada quando o C2 assume.
- **Pilhas**: uma coluna por thread, cada uma com o tamanho reservado e os frames atuais no topo.
- **Heap**: eden, survivor e old em **dente de serra** (decisão do usuário). O eden enche no ritmo em que a pista atende requisições e esvazia a cada coleta jovem. O old cresce devagar e estabiliza. Tudo com o rótulo "coleta simplificada — o GC detalhado vem na próxima fase".
- Diferenças por pista visíveis, sobretudo a native image (sem metaspace nem JIT; image heap pronto do build).
- A miniatura do bloco no mapa também passa a usar o modelo (o heap deixa de ser fixo).
- Textos em PT e EN, com fontes oficiais.

**Não-objetivos**
- Escolher o coletor, regiões do G1, pausas, threads de GC. Tudo isso é a fase 2 do roteiro.
- Parâmetro de memória da máquina ou do container (`-Xmx`, `MaxRAMPercentage`, limite de memória do container). Fica para o gerador de configuração. Nesta fase o tamanho do heap é um exemplo fixo e declarado.
- Memória nativa fora dessas quatro áreas (NMT completo, buffers diretos, malloc).
- Medir a app do usuário. Os números continuam ilustrativos.

**Anti-objetivos**
- Sugerir que o dente de serra é o comportamento de um coletor específico. O texto tem de dizer que é uma simplificação.
- Uma faixa crescer sem limite e estourar o desenho em execuções longas ou com carga alta. Toda faixa satura de forma explicável (o old estabiliza; o metaspace para quando as classes param de carregar).
- Inventar números que pareçam medidos. Os tamanhos padrão do JDK 25 (§3) são reais e mostrados como tal; a ocupação é ilustrativa e mostrada como tal.

## 3. Fatos verificados no JDK 25 local (Temurin 25.0.2, macOS)

Lidos com `java -XX:+PrintFlagsFinal -version` e `-XX:NativeMemoryTracking=summary` em 2026-12-17:

- `ReservedCodeCacheSize` = 240 MB, com `SegmentedCodeCache` ligado: **non-nmethods** ~5,6 MB (código da própria JVM: interpretador, stubs), **profiled** ~117 MB (código do C1 com profiling, níveis 2 e 3), **non-profiled** ~117 MB (código do C2, nível 4, e do C1 sem profiling, nível 1).
- `ThreadStackSize` = `CompilerThreadStackSize` = 1024 KB: cada thread **reserva** 1 MB de pilha. O que ela realmente usa (committed) é bem menos.
- `MetaspaceSize` = 21 MB (o primeiro limite que dispara uma coleta de metaspace); `MaxMetaspaceSize` ilimitado; `CompressedClassSpaceSize` = 1 GB reservado.
- `MaxRAMPercentage` = 25: o heap máximo padrão é 25% da memória da máquina ou do container. `InitialRAMPercentage` = 1,5625.
- `NewRatio` = 2 (old = 2 × young) e `SurvivorRatio` = 8 (eden = 8 × cada survivor). O G1 é o padrão e ajusta o young dinamicamente; a proporção fixa aqui é a simplificação.
- Um `java -version` já reserva 240 MB de code cache e usa ~7,6 MB dele; o metaspace usa ~3,7 MB.

Na native image (GraalVM): não há metaspace (os metadados das classes vão dentro do executável), não há code cache de JIT (o código de máquina fica no executável), e o **image heap** traz os objetos criados no build, prontos no start. O coletor padrão é o Serial, que também tem young e old.

## 4. Abordagens consideradas

1. **Heap em dente de serra já nesta fase** (escolhida pelo usuário). Todas as faixas do zoom têm vida, e o leitor já vê alocação e coleta jovem. Custo: o modelo do heap será trocado na fase de GC.
2. **Heap parado até a fase de GC.** Mais simples, nada a refazer depois. Mas o heap fica a única faixa sem vida, justo a mais conhecida.
3. **Modelo de GC completo agora.** Junta duas fases do roteiro numa só e atrasa o mapa.

Sobre onde calcular: o estado de memória sai de uma **função pura do motor** (`src/engine/memory.ts`), a partir dos eventos e das amostras que a simulação já produz, e é exposto por `stateAt`. A alternativa, calcular na própria UI, espalharia regras nos componentes e não daria para testar no estilo das regras de §6.5.

## 5. O que o usuário vê

### 5.1 Miniatura no mapa (nível 1)
O bloco Memória mostra quatro barras finas com o nome e o valor usado: Metaspace (MB), Code cache (MB), Pilhas (n threads), Heap (eden e old). O heap fixo e o rótulo "ilustrativo" saem. A miniatura passa a ter o botão de zoom, como os outros blocos.

### 5.2 Zoom (nível 2), uma faixa por área, de cima para baixo

**Metaspace.** Barra que cresce com cada `cl.load`. Ao lado, as classes da app como chips (como hoje). Texto: o metaspace guarda os metadados das classes, fora do heap, e cresce conforme as classes carregam.
- Pista AOT cache com o cache aceito: as classes chegam juntas no boot, marcadas "do cache" (reaproveita o selo que já existe no Class loading).
- Native: a faixa aparece como "veio pronto do build" (mesmo padrão visual do `MovedToBuild`), sem barra.

**Code cache.** Três segmentos lado a lado, com o tamanho reservado de cada um (§3). Cada método compilado vira um bloco no segmento certo:
- nível 1 → non-profiled; níveis 2 e 3 → profiled; nível 4 → non-profiled;
- quando o método sobe de nível, o bloco antigo fica marcado como **descartado** (código "not entrant") e some depois de um tempo ilustrativo;
- um deopt marca o bloco do C2 como descartado e o método volta ao interpretador;
- os métodos anônimos da app (`anonymousHotMethods`) entram como uma contagem por segmento, não como blocos individuais.
O segmento non-nmethods começa ocupado desde o boot (interpretador e stubs). Native: "veio pronto do build", sem segmentos.

**Pilhas das threads.** Uma coluna por thread do estado (`threads`), com o rótulo "1 MB reservado" e uma pilha de frames:
- workers executando: os frames da requisição, de baixo para cima, terminando no método ativo (`activeMethodId`);
- threads do C1/C2 ocupadas: um frame "compilando <método>"; ociosas: pilha vazia;
- durante o start (antes de `ready`), uma única thread `main` com os frames do passo em andamento (scan, reflection, DI), já que hoje as threads só existem na execução.

**Heap.** Três áreas proporcionais (eden, survivor, old, na proporção de §3) dentro de um heap máximo de exemplo, com o rótulo "Heap máximo de exemplo: 512 MB (25% de uma máquina de 2 GB)".
- **Eden** enche conforme a alocação e esvazia a cada coleta jovem; um contador mostra quantas coletas jovens já aconteceram.
- **Survivor** recebe uma pequena parte do eden em cada coleta.
- **Old** recebe os objetos de vida longa: começa com o que o start criou e cresce devagar até estabilizar.
- Native: uma quarta área **image heap**, já cheia no start, antes do eden.
- Rótulo fixo na faixa: "coleta simplificada — o GC detalhado vem na próxima fase".

### 5.3 Diferença entre pistas (o que comparar)
- **Start**: a tradicional aloca mais durante o start (scan e reflection criam muitos objetos de metadados) do que o Quarkus JVM, e o old começa maior. Na native image quase nada é alocado no start: o image heap já está pronto.
- **Execução**: a mesma alocação por requisição em todas as pistas; quem atende mais requisições por segundo enche o eden mais rápido e faz mais coletas jovens.
- **Code cache**: a pista AOT cache com o cache aceito põe código nível 2 no profiled (em vez de nível 3) e chega mais cedo ao non-profiled.

### 5.4 Embed e URL
`zoom=memory` passa a abrir o zoom (hoje o bloco já é um `BlockId` válido, mas não é zoomável). Nenhum parâmetro novo.

### 5.5 Textos e fontes
Legenda de cada faixa em PT e EN no painel de explicação. Fontes: a página do comando `java` do JDK 25 (flags de §3), a documentação do code cache segmentado (JEP 197) e o guia de tuning de GC da Oracle para eden, survivor e old.

## 6. Regras do modelo (viram testes, como §6.5 da v1)

1. Metaspace usado = base da JVM + por classe carregada, só cresce, e para de crescer quando as classes param de carregar. Native: não existe.
2. Cada método compilado ocupa exatamente um bloco vivo no code cache, no segmento do seu nível (1 e 4 → non-profiled, 2 e 3 → profiled). Ao subir de nível ou sofrer deopt, o bloco anterior vira descartado.
3. A ocupação do code cache nunca passa do tamanho reservado de cada segmento.
4. Uma pilha por thread do estado, cada uma com 1 MB reservado; a contagem bate com `threads`. Antes de `ready`, só a `main`.
5. Alocação acumulada no run = Σ (requisições atendidas × alocação por requisição) + alocação do start da pista; o número de coletas jovens = alocação acumulada ÷ tamanho do eden, arredondado para baixo; eden usado = o resto.
6. Eden, survivor e old nunca passam do seu tamanho. O old é monotônico e converge para um teto abaixo do seu tamanho (não há coleta do old nesta fase).
7. Alocação do start: tradicional > tradicional + AOT cache aceito > Quarkus JVM > native (≈ 0, com o image heap já ocupado).
8. Com a mesma carga e o mesmo instante, a pista com mais requisições atendidas tem pelo menos tantas coletas jovens quanto a outra.
9. Determinístico: o mesmo `Timeline` e o mesmo instante dão sempre o mesmo estado de memória.

## 7. O que fica com quem constrói

- Os valores ilustrativos: base e custo por classe do metaspace, tamanho de cada bloco no code cache, alocação por requisição e por bean no start, fração promovida para o old, teto do old, tempo até sumir um bloco descartado. Precisam respeitar as regras de §6 e produzir um dente de serra visível na velocidade padrão do player.
- **Coletas rápidas demais para animar**: com carga alta, o eden pode encher várias vezes entre dois quadros. Nesse caso, o eden mostra a ocupação do instante e o contador de coletas passa a ser o destaque; nada deve piscar (respeitando `prefers-reduced-motion` como o resto do app).
- O desenho exato das faixas, desde que caiba nos três tamanhos de layout que o app já trata (contêiner até 440 px, até 720 px e maior).
- Como derivar os frames da requisição a partir do cenário (os métodos quentes e quem chama quem).

### 7.1 Decisões de Claude depois da revisão do construtor
- **Build e antes do run:** na fase de build o zoom mostra as áreas vazias com o aviso "a JVM ainda não iniciou" (native: "o executável está sendo gerado"). O modelo começa no run t=0. O image heap da native aparece cheio a partir do run t=0. A alocação do start se espalha de forma linear entre t=0 e `readyMs`.
- **Cache rejeitado:** a pista AOT cache com o cache rejeitado se comporta, na memória, exatamente como a tradicional (o motor já faz isso: sem `source: 'aot-cache'`, nível 3 em vez de 2).
- **Métodos anônimos:** não viram blocos. A faixa do code cache mostra só os métodos quentes como blocos, mais uma contagem por segmento dos métodos do resto da app, lida do nível de cada um na amostra do motor (que já acompanha esses métodos), numa linha "+ N métodos do resto da app". Eles ocupam espaço no segmento como os quentes. A regra 2 vale para os métodos quentes.
- **Onde ficam os textos:** a legenda de cada faixa e o link da fonte ficam na própria faixa do zoom, não no painel de explicação (que continua seguindo o evento mais recente). Isso ajusta §5.5.
- **Frames da requisição:** um campo opcional `stack?: string[]` em `HotMethod` (os ids dos frames abaixo do método, do mais externo ao mais interno), preenchido no cenário `orders`. Sem o campo, a pilha mostra só o próprio método. Todos os workers que estão executando mostram a mesma pilha (a do método ativo); é uma simplificação declarada.
- **Muitas threads:** a contagem de colunas é sempre igual a `threads`. As colunas estreitam até um mínimo legível e, abaixo disso, a faixa rola na horizontal.

## 8. Verificação

- Testes unitários das regras de §6 em `tests/unit/memory.test.ts`.
- Testes de componente do zoom (as quatro faixas, a variação native e a da pista AOT cache).
- Um teste e2e que abre `embed.html?zoom=memory` e vê as quatro faixas.
- Verificação no navegador: dente de serra visível nas quatro pistas, sem erros no console.
