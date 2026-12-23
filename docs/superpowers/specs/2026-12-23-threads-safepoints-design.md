# Threads virtuais e safepoints — Design

Data: 2026-12-23 · Status: aprovado

Complementa os designs da v1 (`2026-12-08`), da pista AOT cache (`2026-12-17-aot-cache-lane`), do mapa de memória (`2026-12-17-memory-map`) e da fase de GC (`2026-12-18-gc-phase`). Tudo que este documento não muda continua valendo de lá: números ilustrativos, PT/EN, embed, motor determinístico.

## 1. Intenção e o porquê

É o item 3 do roteiro. Hoje os workers da simulação só usam CPU: nunca esperam banco nem rede. Por isso não dá para mostrar para que servem as threads virtuais. E uma pausa de GC para todos os workers no mesmo instante, sem mostrar que cada thread precisa antes chegar a um safepoint.

**Decisão do usuário:** o tipo de thread **muda a vazão** (caminho 1 do §4).

Leitura de Claude, não confirmada pelo usuário: o leitor deve sair com duas ideias.
1. Thread virtual dá **escala, não velocidade**. Ela ajuda quando as requisições esperam, e não ajuda quando só usam CPU.
2. Uma pausa tem duas partes: **esperar todas as threads pararem** e **fazer o trabalho**.

## 2. Objetivos, não-objetivos, anti-objetivos

**Objetivos**
- Ajuste "Threads da app": plataforma ou virtuais.
- Ajuste "Espera por requisição (banco, rede)", em ms.
- Vazão limitada pelo menor entre a CPU e, com threads de plataforma, o pool de 200 threads.
- Zoom da CPU: threads virtuais montam numa carrier, desmontam ao esperar e voltam para a fila. Com plataforma, a thread que espera continua presa à requisição.
- Pausas em duas etapas: "chegando ao safepoint" e "parado no safepoint".
- Teto do pool visível no gráfico de comparação.
- Flags, textos PT/EN e fontes oficiais.

**Não-objetivos**
- Simular pinning. Fica uma nota (§5.6).
- Threads virtuais mudando a alocação ou o GC. As pilhas no heap aparecem como texto e contagem, sem peso no modelo.
- Código reativo (event loop) do Quarkus.
- Percentis de latência e fila de requisições no tempo.
- Safepoints que não são de GC, e handshakes por thread.
- Simular um laço longo que atrasa o safepoint. Fica a flag com a explicação (§5.5).
- Linha do tempo JFR (item 5). Os eventos só ganham o campo que ela vai usar.

**Anti-objetivos**
- Threads virtuais parecerem mais rápidas em qualquer caso. Com espera zero, a vazão tem de ser **igual** nos dois tipos.
- Mudar os links e embeds já publicados. Com os padrões, vazão, eventos e durações ficam idênticos aos de hoje.
- Núcleos parecerem ocupados quando o limite é o pool. A CPU sobrando é a lição.
- Números ilustrativos parecerem medidos.

## 3. Fatos verificados (JDK 25)

**Medido em 2026-12-23** no Temurin 25.0.2, macOS, 8 CPUs, 2 rodadas. A espera é `Thread.sleep`, e cada tarefa usa 67 µs de CPU:

| Teste | 200 threads de plataforma | Threads virtuais |
|---|---|---|
| 20.000 tarefas, 50 ms de espera | 5.376 e 5.327 ms | 400 e 265 ms |
| 100.000 tarefas, só CPU | 1.017 e 998 ms | 1.033 e 1.466 ms |

A primeira linha com plataforma dá cerca de 3.700 tarefas/s, perto do teto teórico de 200 ÷ 0,05 s = 4.000. Na segunda, as virtuais não ganharam nada. É um teste local curto, não um benchmark.

**Threads virtuais**
- "They exist to provide scale (higher throughput), not speed (lower latency)" ([guia do Java 25](https://docs.oracle.com/en/java/javase/25/core/virtual-threads.html)).
- Desmontam em geral ao fazer E/S bloqueante. A thread de plataforma que as executa é a carrier (mesmo guia).
- Executar código nativo ainda prende a virtual à carrier (mesmo guia). `synchronized` não prende mais desde o JDK 24 ([guia do Quarkus](https://quarkus.io/guides/virtual-threads), que cita a JEP 491).
- O escalonador é um `ForkJoinPool` FIFO. `jdk.virtualThreadScheduler.parallelism` = CPUs disponíveis; `maxPoolSize` = máx(parallelism, 256) (`VirtualThread.java`, tag `jdk-25-ga`). Não há preempção por tempo (guia do Quarkus).
- As carriers se chamam `ForkJoinPool-1-worker-N` (visto no teste local).
- A pilha de uma virtual desmontada fica no heap, em objetos *stack chunk* (`stackChunkOop.hpp`).

**Pools padrão**
- Tomcat no Spring Boot: `server.tomcat.threads.max` = 200, sem efeito com threads virtuais ligadas (`ServerProperties.java`, 3.5.0).
- Quarkus: máx(8 × CPUs, 200) (`ThreadPoolConfig.java`, 3.20.0). Dá 200 até 25 CPUs.
- A native image aceita threads virtuais (changelog do SubstrateVM).

**Safepoints**
- O log `-Xlog:safepoint` separa "Reaching safepoint" e "At safepoint". No teste local, com só 3 pausas do G1, a chegada levou de 0,10 a 0,21 ms, e o trabalho, de 1,7 a 15,7 ms.
- Threads bloqueadas ou em código nativo já contam como seguras, e a JVM não espera por elas (`safepoint.cpp`, `safepoint_safe_with`).
- Laços contados: G1 e ZGC usam `UseCountedLoopSafepoints=true` e `LoopStripMiningIter=1000`. Serial e Parallel usam `false` e `0` (lido com `-XX:+PrintFlagsFinal`).

**Não lidas:** as páginas das JEPs 444, 491 e 312 recusaram o acesso automático (403). Nada aqui depende só delas.

## 4. Abordagens consideradas

1. **Mudar a vazão com dois ajustes** (escolhida pelo usuário). Tipo de thread e espera entram no motor. Ganha: mostra o teto do pool e o empate sem espera. Custa: mexe no motor e pede regras novas.
2. **Pista nova "tradicional + threads virtuais".** Lado a lado na comparação, mas com mais uma pista, e a escolha não valeria para Quarkus e native.
3. **Só visual.** Barata, mas não mostra o ganho.

## 5. O que o usuário vê

### 5.1 Ajustes e URL
- **Threads da app**: `threads=platform|virtual`, padrão `platform`. Vale para todas as pistas.
- **Espera por requisição**: `io=0..1000` (ms, inteiro), padrão 0. Controle deslizante de 0 a 200, de 5 em 5; se a URL trouxer mais que 200, o máximo do controle acompanha.
- Com virtuais e espera zero, uma dica avisa: "Sem espera, threads virtuais não aumentam a vazão. Aumente a espera para ver a diferença."
- Os dois entram no link de compartilhar e no embed. Valor inválido cai no padrão; valor fora da faixa vai para o limite.

### 5.2 Gráfico de comparação
- Com espera maior que zero, uma linha horizontal marca o teto de 200 threads: "teto de 200 threads de plataforma: ≈ 4.000 req/s".
  - Com plataforma, as curvas encostam nela.
  - Com virtuais, passam por cima, e a linha serve de comparação.
  - A linha fica em 200 ÷ espera. A escala do gráfico cresce para incluí-la quando ela está até 5% acima da curva mais alta. Acima disso, a linha some e o texto fica. Assim ela não achata as curvas.
- Com plataforma e espera, as pistas podem empatar no teto, inclusive a native. O texto diz: "o limite aqui é o número de threads, não a CPU".

### 5.3 Bloco de CPU
Com **espera zero**, tudo fica como hoje, exceto que no modo virtual os workers dão lugar às carriers, uma por CPU ativa, cada uma com uma virtual montada.

Com **espera maior que zero**, os núcleos ocupados pela app passam a refletir o uso real de CPU, arredondado para cima (pelo menos 1 quando há requisições) e sem o limite atual de 8 workers:

```
Threads de plataforma, 10.000 req/s, 50 ms         Threads virtuais, mesma carga
Núcleo 0  worker-1                                 Núcleo 0  carrier-1 ◂ vt-812
Núcleo 1  ocioso                                   Núcleo 1  ocioso
Pool: 200 de 200 · 1 na CPU · 199 esperando        Em andamento: ≈ 501 · 1 montada · 500 esperando
Carga acima do teto: 6.000 req/s sem thread        Pilhas das que esperam: no heap
```

- **Zoom, modo virtual:** três áreas, "prontas para rodar", "montadas" e "esperando (desmontadas)". Uma amostra de até 12 virtuais circula entre elas, no ritmo da história e marcada como ilustrativa. Os totais de montadas e esperando vêm do modelo. "Prontas" não tem total: a área só enche quando a carga passa da capacidade da CPU, e o texto mostra o excesso em req/s.
- **Zoom, modo plataforma:** as mesmas threads circulam entre "na CPU" e "esperando, ainda ocupando uma thread do pool".
- **Miniatura:** só os núcleos e uma linha com o total em espera.

### 5.4 Pausa em duas etapas
- **Chegando ao safepoint:** os workers (ou carriers) nos núcleos param um a um. As threads de GC ainda não começaram.
- **Parado no safepoint:** todos parados, com as threads de GC nos núcleos, como hoje.
- Threads que estão esperando não atrasam a chegada. O texto explica, e os totais de espera continuam na tela durante a pausa.
- A etapa de chegada ocupa o primeiro terço do tempo de exibição da pausa, com no máximo 100 ms de história. O texto mostra a duração simulada das duas partes e mantém o rótulo "ampliada".
- A parada por alocação do ZGC (`gc.stall`) **não** tem etapa de safepoint: cada thread para por conta própria.

### 5.5 Zoom de memória e painel de flags
- **Pilhas:** com espera e plataforma, uma linha diz "pool: até 200 threads, 1 MB reservado cada (reservado não é usado)". Com virtuais, aparecem as pilhas das carriers e "≈ N pilhas de threads virtuais guardadas no heap".
- **Flags, no modo virtual:** `jdk.virtualThreadScheduler.parallelism` e `maxPoolSize`.
- **Flags, no modo plataforma:** o tamanho do pool (200), dizendo que é padrão do servidor (Tomcat, Quarkus), e não da JVM.
- **Flags, sempre:** `UseCountedLoopSafepoints` e `LoopStripMiningIter` conforme o coletor. A regra explica por que um laço longo pode atrasar a chegada ao safepoint com Serial e Parallel.

### 5.6 Notas
- **Pinning:** "Desde o JDK 24, `synchronized` quase nunca prende a thread virtual. Código nativo ainda prende. O evento JFR `jdk.VirtualThreadPinned` mostra os casos acima de 20 ms."
- **Como ligar:** `spring.threads.virtual.enabled=true` no Spring Boot; `@RunOnVirtualThread` no Quarkus.

## 6. Regras do modelo (viram testes)

1. **Compatibilidade:** com `threads=platform` e `io=0`, amostras, eventos, durações e resumos são idênticos aos de antes, exceto pelo campo novo `safepointMs` nos eventos de pausa.
2. **Empate sem espera:** com `io=0`, a vazão de `virtual` é igual à de `platform` em todas as pistas, com qualquer número de CPUs.
3. **Teto do pool:** com `platform` e `io>0`, capacidade = mín(CPU, 200 ÷ (espera + CPU por requisição)). O limite da CPU já vem com o desconto dos ciclos concorrentes e das barreiras do GC, que não reduzem o do pool. As pausas reduzem os dois. Com `io=50`, fica abaixo de 4.000 req/s e acima de 3.900 depois do aquecimento, fora das pausas.
4. **Virtuais sem teto:** com `virtual`, a espera não muda a capacidade, que é a mesma de `io=0` com a mesma carga atendida.
5. **Mais espera, menos vazão:** com `platform`, aumentar `io` nunca aumenta a capacidade do pool.
6. **CPU como limite:** quando a CPU é o menor limite, os dois tipos empatam mesmo com espera.
7. **Lei de Little:** em andamento = atendidas/s × (espera + CPU por requisição). Com `platform`, nunca passa de 200. Na CPU (ou montadas) = arredondado para cima, no máximo as CPUs ativas; esperando = em andamento − na CPU. A conta usa a vazão sem o corte das pausas, para os totais não caírem a zero durante uma pausa.
8. **Safepoint:** `safepointMs` é maior que zero e menor que a duração em toda pausa de GC, e `gc.stall` não tem o campo. A maior pausa do ZGC continua abaixo de 1 ms.
9. **Etapas na tela:** durante a chegada, o número de workers parados nunca diminui, e nenhuma thread de GC da pausa ocupa núcleo. Na etapa parada, nenhum worker ocupa núcleo.
10. **Determinismo:** mesmos parâmetros e mesmo `t` dão o mesmo estado, inclusive a amostra que circula.

## 7. Decisões de Claude (para o usuário conferir)

1. **O tempo de chegada sai do custo fixo que a pausa já tinha.** Esse custo já incluía o safepoint. A pausa ganha a divisão sem ficar mais longa, e a regra 1 vale.
2. **Pool de 200 em todas as pistas,** mesmo com mais de 25 CPUs, onde o Quarkus usaria mais. A comparação fica justa e o texto fica simples.
3. **Com espera zero o pool não limita,** nem com mais de 200 CPUs. É uma simplificação, exigida pelas regras 1 e 2.
4. **O teto usa capacidade, como todo o gráfico.** Ele aparece mesmo com carga baixa.
5. **A desaceleração da compilação do JIT continua usando a carga pedida,** como hoje.
6. **Uma pausa zera a capacidade também para o pool.** As esperas que terminariam durante a pausa não são modeladas.
7. **As regras da v1 sobre ordem das pistas e aquecimento valem com `io=0`.** Com o teto do pool, empatar é o resultado certo.

8. **O rótulo "aquecido" segue o limite da CPU,** e não a vazão cortada pelo pool. Senão, com o teto do pool, uma pista apareceria aquecida ainda com código interpretado.
9. **"Prontas para rodar" não tem número.** O excesso de carga não tem limite no modelo, e um total seria inventado.
10. **Sempre há pelo menos um núcleo ocupado quando há requisições,** mesmo que o uso real seja uma fração dele.
11. **O texto do limite segue a capacidade, como as curvas** (decisão de Claude na revisão final). Ele aparece quando a capacidade de uma pista termina no limite do pool, com qualquer carga, e diz se isso vale para todas as pistas ou só para algumas. Nesse caso a linha do teto também fica, mesmo mais de 5% acima das curvas. No bloco de CPU, quando a CPU é o limite, o pool de plataforma aparece cheio (200 de 200), porque o excesso ocupa as threads livres e espera a CPU. "Prontas para rodar" ganha então um número, uma exceção ao item 9, que continua valendo para as virtuais.

Os itens 8 a 10 e os detalhes de escala, arredondamento e barreiras vieram da revisão independente do documento, que testou o texto contra o motor atual.

**Fica com quem constrói:** o valor de `safepointMs` por coletor, dentro da regra 8; o ritmo da amostra que circula; o desenho exato das três áreas; nomes de arquivos e componentes.

## 8. Verificação

- Testes de unidade para as regras do §6.
- Testes de componente para os ajustes, o zoom da CPU nos dois modos, as duas etapas da pausa e a linha do teto.
- E2E com `?mode=map&zoom=cpu&threads=virtual&io=50&load=10000` e com a comparação em `io=50`.
- Conferência visual em desktop e em 375 px, em PT e EN, sem erros no console e com movimento reduzido.
- Testes, `svelte-check`, build e e2e verdes antes da mesclagem.
