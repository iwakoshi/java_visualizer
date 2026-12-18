# Fase de GC (coletores, pausas e vazão) — Design

Data: 2026-12-18 · Status: aprovado

Complementa o design da v1 (`2026-12-08-java-visualizer-design.md`), o da pista AOT cache (`2026-12-17-aot-cache-lane-design.md`) e o do mapa de memória (`2026-12-17-memory-map-design.md`). Tudo que este documento não muda continua valendo de lá: números ilustrativos, PT/EN, embed, regras de §6.5, motor determinístico.

## 1. Intenção e o porquê

O mapa de memória mostra o heap como um dente de serra genérico, com o rótulo "coleta simplificada — o GC detalhado vem na próxima fase". Esta é essa fase. Ela é o item 2 do roteiro combinado: trocar o coletor (Serial, Parallel, G1, ZGC), ver objetos nascendo e morrendo, as regiões, as pausas e as threads de GC derivadas das CPUs.

Decisão do usuário: **as pausas mudam a vazão**. O gráfico de comparação mostra o custo de cada coletor, e não só um desenho diferente.

Decisão do usuário: **cada coleta é um evento na linha do tempo**, com início, fim e tipo. O mesmo evento alimenta o gráfico, o zoom de memória e o bloco de CPU, e será reaproveitado pela linha do tempo no estilo JFR (item 5 do roteiro).

Leitura de Claude, não confirmada pelo usuário: o leitor deve sair entendendo a troca entre **pausa** e **vazão**. Parallel atende mais requisições, mas para tudo por mais tempo. ZGC quase não para, mas divide as CPUs com a app. G1 fica no meio e é o padrão. E a JVM escolhe o Serial sozinha em máquinas pequenas.

## 2. Objetivos, não-objetivos, anti-objetivos

**Objetivos**
- **Ajuste "Coletor (GC)"**: Padrão da JVM, Serial, Parallel, G1, ZGC. "Padrão" segue a ergonomia do JDK 25 (§3) e mostra qual coletor ela escolheu.
- **Ajuste "Memória (máquina ou container)"** (proposta de Claude, ver §7.1). O heap máximo passa a ser 25% dela, como no JDK 25. Isso permite ver coletas cheias em heaps pequenos e a regra que troca G1 por Serial.
- **Eventos de coleta no motor**, por pista: coleta jovem, coleta cheia, ciclo concorrente e coleta mista. Cada evento traz início, duração, MB liberados e promovidos, e threads usadas.
- **Vazão afetada**:
  - uma pausa que para tudo tira a capacidade da app durante a pausa;
  - um ciclo concorrente tira CPUs da app enquanto dura;
  - G1 e ZGC pagam um pequeno custo fixo de barreiras.
- **Bloco de CPU**: threads de GC aparecem nos núcleos, e os workers param durante a pausa.
- **Zoom de memória**: o heap tem a forma de cada coletor.
  - Serial e Parallel: young e old contíguos.
  - G1: uma grade de regiões que trocam de papel.
  - ZGC: páginas com geração jovem e velha.
  - Pontinhos de objetos nascem no eden; a maioria morre na coleta, e os sobreviventes envelhecem até o old.
- **Gráfico de comparação**: uma marca para cada pausa, e por pista "% do tempo em pausa" e "maior pausa".
- **Painel de flags**: `UseXxxGC`, `MaxHeapSize`, `ParallelGCThreads` e `ConcGCThreads` com a regra de cada coletor, além de `G1HeapRegionSize` e `MaxGCPauseMillis` quando o G1 está ativo.
- **AOT cache**: a pista passa a seguir o coletor escolhido, com o comportamento medido no JDK 25 (§3).
- Textos em PT e EN, com fontes oficiais.

**Não-objetivos**
- Shenandoah, Epsilon e o G1 da native image (só existe no Oracle GraalVM, em Linux).
- Objetos humongous do G1, falhas de evacuação e Full GC do G1. O cenário não tem objetos grandes.
- Percentis de latência (p99). Mostramos só a maior pausa e o tempo total em pausa.
- Safepoints em geral e threads virtuais (item 3 do roteiro).
- A linha do tempo JFR (item 5). Esta fase só deixa os eventos prontos para ela.
- Medir a app do usuário. Os números continuam ilustrativos.

**Anti-objetivos**
- Um coletor "vencer em tudo". O gráfico tem de mostrar a troca: nenhum coletor pode ter, ao mesmo tempo, a maior vazão e a menor pausa.
- Pausas invisíveis por serem curtas. Uma pausa de 5 ms simulados dura 1 ms de história. Toda pausa tem uma duração mínima de exibição, rotulada "ampliada para ficar visível".
- Inventar números que pareçam medidos. As flags e a ergonomia do §3 são reais e mostradas como tal. As durações de pausa e os custos são ilustrativos e mostrados como tal.
- O heap crescer sem limite ou o old nunca encher. Em qualquer combinação de ajustes, o desenho cabe e satura de forma explicável.

## 3. Fatos verificados no JDK 25 local (Temurin 25.0.2, macOS)

Lidos em 2026-12-18 com `java -XX:+PrintFlagsFinal -version` (com `-XX:ActiveProcessorCount=n` e `-Xmx512m`) e com um teste do AOT cache (`-XX:AOTCacheOutput` / `-XX:AOTCache`):

**Ergonomia**
- O padrão é o **G1**.
- Com 1 CPU ativa a JVM escolhe o **Serial**, porque a máquina não é "server class".
- A regra do HotSpot (`os::is_server_class_machine`) também exige memória de pelo menos 2 GB − 256 MB = 1792 MB. As duas condições têm de valer; se uma falhar, o padrão é o Serial.
  - Em container, a memória física vista no Linux é o limite do container (Red Hat, "Java in single-core containers").
  - A regra não olha `MaxRAM`: com `-XX:MaxRAM=1g` e 2 CPUs, a JVM local ainda escolheu G1. Por isso o ajuste do §5.1 se chama "memória do container", e não `MaxRAM`.

**Threads de GC por CPUs ativas**

| CPUs | G1/Parallel `ParallelGCThreads` | G1 `ConcGCThreads` | ZGC `ParallelGCThreads` | ZGC `ConcGCThreads` |
|---|---|---|---|---|
| 2 | 2 | 1 | 2 | 1 |
| 4 | 4 | 1 | 3 | 1 |
| 8 | 8 | 2 | 5 | 2 |
| 16 | 13 | 3 | 10 | 4 |
| 32 | 23 | 6 | 20 | 8 |

- G1 e Parallel seguem a regra já modelada: 1:1 até 8 CPUs, depois 8 + 5/8 das CPUs extras.
- No G1, `ConcGCThreads` = (ParallelGCThreads + 2) / 4.
- No ZGC, ≈ 60% das CPUs (arredondado para cima) e `ConcGCThreads` ≈ 25% (arredondado para cima).
- Serial: 0 threads paralelas; a coleta roda numa só thread.

**Flags por coletor (heap de 512 MB)**
- G1: `G1HeapRegionSize` = 1 MB, `MaxGCPauseMillis` = 200, `InitiatingHeapOccupancyPercent` = 45, `GCTimeRatio` = 12.
- Serial e Parallel: `NewRatio` = 2, `SurvivorRatio` = 8, `GCTimeRatio` = 99.
- `MaxTenuringThreshold`: 15 (7 no ZGC).
- O ZGC do JDK 25 é sempre geracional: o modo não geracional saiu no JDK 24 (JEP 490).

**AOT cache × coletor (JDK 25)**
- Cache treinado com G1 e rodado com Serial, Parallel ou G1: **aceito**, com classes e objetos guardados (com Serial e Parallel a região de heap é carregada).
- Treinado com G1 e rodado com ZGC, ou treinado com ZGC e rodado com Serial ou G1: **recusado**. A JVM imprime `[warning][aot] Unable to use AOT cache.` e diz que o estado de `UseCompressedOops` difere.
- Treinado e rodado com ZGC: **aceito**, com as classes vindas do cache (621 de 623 no teste), mas **sem objetos guardados**. O cache de objetos com qualquer coletor só chega no JDK 26 (JEP 516).

**Native image:** o coletor padrão do GraalVM CE é o Serial, com young e old.

## 4. Abordagens consideradas

1. **Coletas como eventos na linha do tempo** (escolhida pelo usuário).
   - O laço do motor acumula a alocação a cada passo de 50 ms e decide as coletas no próprio laço.
   - Pausas e ciclos concorrentes reduzem a capacidade dos passos em que caem.
   - Ganha: um evento só para o gráfico, o zoom e o bloco de CPU, e o JFR reaproveita os eventos.
   - Custa: mexe no laço do JIT, no da native e nos testes de vazão.
2. **Fator médio por coletor.** Simples, mas o gráfico só fica mais baixo, sem quedas. As pausas do bloco de CPU teriam de ser inventadas à parte.
3. **Simular objeto por objeto.** Pesado demais para o navegador em todas as pistas, e deixa de ser previsível. Descartada.

Sobre onde calcular: um módulo puro novo do motor (`src/engine/gc.ts`), avançado passo a passo pelos laços de `runJit` e `runNative`. O estado do heap vira parte de cada amostra. `memoryAt` passa a ler o heap da amostra, em vez da fórmula do dente de serra.

## 5. O que o usuário vê

### 5.1 Ajustes e URL
- **Coletor (GC)**: `gc=default|serial|parallel|g1|zgc`, padrão `default`.
  - Com "Padrão", o rótulo mostra a escolha: "Padrão (G1)" ou "Padrão (Serial: menos de 2 CPUs)".
  - Vale para as pistas da JVM. A pista native mostra "Serial (native image)" e ignora o ajuste.
- **Memória (máquina ou container)**: `ram=1|2|4|8|16` (GB), padrão 2. Assim o heap padrão continua 512 MB e nada muda para quem já usa o visualizador.
- Os dois ajustes entram no link de compartilhar e no embed.

### 5.2 Gráfico de comparação
- A curva de vazão cai durante as pausas e fica mais baixa durante os ciclos concorrentes.
- Cada pausa ganha um traço no eixo da pista, mesmo quando a queda média é pequena demais para aparecer na curva.
- Por pista: "em pausa: x% do tempo · maior pausa: y ms".

### 5.3 Bloco de CPU (miniatura e zoom)
- **Pausa que para tudo**: os workers vão para "parados pelo GC" e as threads de GC ocupam os núcleos (1 no Serial, `ParallelGCThreads` nos outros, limitado pelos núcleos).
- **Ciclo concorrente** (marcação do G1, ciclos do ZGC): as `ConcGCThreads` disputam núcleos com os workers, como hoje fazem as threads do JIT.
- A pausa dura no mínimo um tempo de exibição fixo, com o rótulo "ampliada".

### 5.4 Zoom de memória: faixa do heap
A faixa do heap passa a ter a forma de cada coletor. O rótulo "coleta simplificada" sai.
- **Serial / Parallel**: eden, survivor e old contíguos, como hoje, mas dirigidos pelos eventos. As coletas jovens esvaziam o eden. O old enche com o que é promovido e só esvazia numa coleta cheia.
- **G1**: uma grade de regiões, cada uma colorida pelo papel (livre, eden, survivor, old).
  - Na coleta jovem, as regiões de eden viram livres e algumas viram survivor ou old.
  - Ao passar de 45% de ocupação, começa a marcação concorrente; depois vêm coletas mistas que liberam regiões old.
  - Com 1 MB por região, 512 MB são 512 regiões. A grade pode agrupar regiões e dizer quantas há por quadrado (§7).
- **ZGC**: páginas com cor por geração (jovem, velha). Os ciclos rodam enquanto a app aloca, com uma barra "ciclo em andamento".
- **Objetos**: pontinhos ilustrativos nascem no eden no ritmo das requisições. Na coleta, a maioria some e poucos passam ao survivor, com uma idade que sobe até o old. Não é 1:1 com objetos reais, e o texto diz isso.
- **Contadores**: coletas por tipo, MB liberados na última coleta, maior pausa.
- **Native**: o image heap continua à parte; young e old seguem o modelo do Serial.

### 5.5 Painel de flags e explicação
- **Painel de flags**: as flags do §3 com a regra de cada uma, incluindo a da ergonomia ("com menos de 2 CPUs ou menos de ~1792 MB, a JVM escolhe Serial").
- **Painel de explicação**: legendas dos eventos novos (`gc.young`, `gc.full`, `gc.mixed`, `gc.concurrent`) em PT e EN.
- **Fontes**: o guia de tuning de GC da Oracle (JDK 25), a página do comando `java` do JDK 25, a JEP 439 (ZGC geracional), a JEP 490 e a JEP 516.

### 5.6 Pista AOT cache
- O cache segue o coletor da execução.
- O ajuste "AOT cache recusado" passa a significar "treinado com um coletor incompatível": G1 no treino quando a execução usa ZGC, e ZGC no treino nos outros casos.
- A legenda de `aot.rejected` passa a citar os dois coletores.
- Com ZGC e cache aceito, a legenda diz que os objetos guardados não vêm no JDK 25 (só classes) e cita a JEP 516.

## 6. Regras do modelo (viram testes, como §6.5 da v1)

1. **Determinismo**: os mesmos parâmetros geram os mesmos eventos de GC.
2. **Ergonomia**:
   - `gc=default` resolve para G1 com 2 ou mais CPUs ativas e memória de pelo menos ~1792 MB;
   - para Serial com 1 CPU ou `ram=1`;
   - a pista native é sempre Serial.
3. **Threads**: `ParallelGCThreads` e `ConcGCThreads` batem com a tabela do §3 para cada coletor. Serial usa 1 thread na pausa.
4. **Pausa máxima** com carga alta, depois do aquecimento e com mais de 1 CPU: Serial > Parallel ≥ G1 > ZGC. A maior pausa do ZGC fica abaixo de 1 ms simulado.
   - **Nota (correção do stall, 2026-12-18):** a parada por alocação do ZGC (`gc.stall`, "Allocation Stall" no log do JDK) não é uma pausa de GC: fica fora da "maior pausa" e desta regra. Ela para os workers, então conta como tempo parado na vazão e na tela, e o resumo da comparação a mostra à parte ("· paradas por alocação: x%") só quando existe. O atraso concorrente do ZGC é limitado a max(trabalho do ciclo, `ZGC_STALL_BACKLOG_MS`); ciclos old do ZGC têm fila própria (ZGC geracional coleta old e young de forma independente, JEP 439).
5. **Vazão** com carga alta e mais de 1 CPU: Parallel > G1 > ZGC, e Parallel > Serial. Com 1 CPU, Serial ≈ Parallel.
6. **Heap menor, mais coletas**: reduzir `ram` aumenta o número de coletas jovens no mesmo período, com a mesma carga.
7. **Coleta cheia**:
   - com Serial ou Parallel, o old só esvazia numa coleta cheia, e ela acontece quando o old passa do limite;
   - com G1, há marcação concorrente e depois coletas mistas, sem coleta cheia;
   - com ZGC, não há pausa longa.
   - **Ajuste de calibragem:** com `ram=1` e carga alta, cada coletor mostra o seu mecanismo dentro dos 120 s simulados.
8. **Carga baixa**: com pouca carga, a perda de vazão por GC fica abaixo de 1% em todos os coletores (o GC some do gráfico).
9. **Consistência**: o heap da amostra bate com a soma dos eventos. O eden nunca passa do tamanho dele, e o old nunca passa do dele. O que foi liberado e promovido fecha a conta da alocação.
10. **Pausas param a app**: durante uma pausa que para tudo, nenhuma requisição é atendida naquele intervalo. O bloco de CPU mostra os workers parados no mesmo instante.
11. **AOT cache**: os casos de aceito e recusado do §3, em cada coletor.
12. **Compatibilidade**: com `gc=default` e `ram=2` o mapa de memória continua fazendo sentido. Os testes antigos de vazão podem mudar de número, mas as regras do §6.5 da v1 (ordem das pistas, aquecimento) continuam valendo.

## 7. O que fica com quem constrói

- Os valores das constantes ilustrativas, dentro das regras do §6:
  - custo de cópia por MB;
  - fração que sobrevive;
  - limite do old;
  - duração da marcação e dos ciclos;
  - custo de barreiras do G1 e do ZGC;
  - duração mínima de exibição de uma pausa.
- Como a grade do G1 agrupa regiões quando há muitas, e o desenho exato das páginas do ZGC.
- O ritmo e a quantidade dos pontinhos de objetos (só ilustrativo).
- Como `runJit` e `runNative` compartilham o passo do GC sem duplicar código.

### 7.1 Propostas de Claude para o usuário conferir
- **Ajuste de memória (`ram`) nesta fase.** O design do mapa de memória deixou a memória do container para o gerador de configuração. Proponho trazê-la agora por dois motivos: sem ela o old de 341 MB quase nunca enche em 120 s, e a regra "pouca memória → Serial" fica impossível de mostrar. O padrão de 2 GB não muda nada para quem já usa o visualizador.
- **"Recusado" muda de significado**: passa a ser "treinado com coletor incompatível", segundo o que o JDK 25 faz de verdade (§3).
- **Pausas com duração mínima de exibição**, rotuladas como ampliadas.
- **Native fixa no Serial**, com o ajuste ignorado e avisado.

### 7.2 Decisões de Claude depois da revisão do construtor
1. **O que a pausa corta.**
   - A amostra continua sendo a capacidade, agora como média do passo: capacidade × (1 − ms em pausa no passo / 50).
   - O atendido continua `min(carga, capacidade)`, então a alocação (e o ritmo das coletas) cai junto durante as pausas.
   - O GC roda dentro do laço de passos existente. As pausas também ficam como intervalos nos eventos, e o gráfico desenha uma marca por evento.
   - `memoryAt` passa a ler o heap guardado em cada amostra.
2. **Sem GC na partida.**
   - As coletas só acontecem a partir de `readyMs`, e o tempo de partida não muda com o coletor.
   - O heap em `readyMs` começa semeado pela alocação da partida: a fração viva vai para o old, o resto fica no eden, limitado ao tamanho dele.
   - É uma simplificação declarada, que mantém os testes de partida.
3. **AOT cache com ZGC**: só o texto muda. Nenhuma penalidade de partida é modelada, porque não foi medida.
4. **`ram` vale com ou sem container.**
   - O rótulo é "Memória (máquina ou container)" e a URL `ram=`.
   - `ram=1` resolve `gc=default` para Serial com qualquer número de CPUs, como faz o HotSpot.
5. **Native usa o mesmo heap máximo** (25% de `ram`) e as mesmas proporções do Serial, para a comparação entre pistas ser justa. É uma simplificação declarada: o padrão da native image é outro.
6. **Os números absolutos dos testes antigos podem mudar.** As regras do §6.5 da v1 (ordem das pistas, aquecimento) têm de continuar valendo.
7. **Young e old com tamanho fixo**, derivado de `ram` por `NewRatio` e `SurvivorRatio`, em todos os coletores. G1 e ZGC só mudam o desenho (regiões, páginas) e o mecanismo de coleta. O young adaptativo fica fora.
8. **G1 ou ZGC forçados com 1 CPU** rodam normalmente, com as threads concorrentes disputando o único núcleo. Na regra 5, "≈" significa diferença de no máximo 5% na vazão média depois do aquecimento.

## 8. Verificação

- Testes de unidade para as regras do §6, no estilo de `tests/unit/jit.test.ts` e `memory.test.ts`.
- Testes de componente para a faixa do heap de cada coletor e para a marca de pausa no gráfico.
- Um e2e com `?mode=map&zoom=memory&gc=g1&ram=1` e outro com `gc=zgc` em comparação.
- Conferência visual em desktop e em 375 px, sem erros no console.
- `svelte-check`, build e e2e verdes antes da mesclagem.
