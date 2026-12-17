# Pista "Tradicional + AOT cache" (Projeto Leyden) — Design

Data: 2026-12-17 · Status: aprovado

Complementa o design da v1 (`2026-12-08-java-visualizer-design.md`). Tudo que este documento não muda continua valendo de lá: números ilustrativos, PT/EN, embed, regras de §6.5.

## 1. Intenção e o porquê

O primeiro post diz que o Quarkus ficou famoso por levar trabalho do runtime para o build, e que a native image é o extremo disso. Falta um degrau: **o próprio JDK passou a fazer isso**, sem trocar de framework, com o AOT cache do Projeto Leyden. A nova pista mostra esse degrau. Ela fica entre a tradicional e a native image: um build mais longo, com uma execução de treino, em troca de um start mais curto e de um aquecimento mais rápido, mas ainda com JIT.

Leitura de Claude, não confirmada pelo usuário: o objetivo é fechar o argumento do post ("levar trabalho para o build deixou de ser coisa só do Quarkus").

## 2. Objetivos, não-objetivos, anti-objetivos

**Objetivos**
- Uma quarta pista, **"Framework tradicional + AOT cache"**, com o mesmo app da pista tradicional.
- Build: o passo de **treino** (a app roda de verdade e o JDK grava o que viu) e a **criação do cache**.
- Start: classes que **já chegam carregadas e ligadas** do cache (JEP 483).
- Aquecimento: métodos que **sobem de nível mais cedo** porque o perfil do treino já existe (JEP 515), com C1 e C2 ainda trabalhando em runtime.
- Um ajuste **"cache rejeitado"**: a JVM roda com um GC diferente do treino, imprime o aviso e segue sem o cache; a pista volta a se comportar como a tradicional, mas o build já pagou o treino.
- Fontes de cada passo apontando para os JEPs, em PT e EN.

**Não-objetivos**
- Nada além do **JDK 25** (decisão do usuário). Código compilado no cache (JEP 544, previsto para versões futuras) e cache de objetos com qualquer GC (JEP 516, JDK 26) não aparecem como comportamento; o JEP 544 pode ser citado apenas num texto de explicação, como "ainda não no JDK 25".
- AOT cache nas pistas Quarkus JVM ou native.
- Medir de verdade a app do usuário. Números continuam ilustrativos.

**Anti-objetivos**
- Sugerir que o AOT cache elimina o JIT ou o aquecimento. No JDK 25 os métodos ainda começam interpretados e o C1/C2 ainda compilam em runtime.
- Sugerir que o cache vale para qualquer execução. Ele depende de a execução bater com o treino, e o ajuste "cache rejeitado" existe para ensinar isso.
- Nomear framework. A pista é a tradicional genérica com uma flag de JVM a mais.

## 3. Fatos verificados no JDK 25 local (Temurin 25.0.2)

Medidos em 2026-12-17 com uma app pequena (`HashMap`, streams, `HttpClient`, `java.time`):

- `java -XX:AOTCacheOutput=app.aot -cp app.jar App` treina e cria o cache num só comando (JEP 514). A saída mostra duas etapas: grava uma configuração temporária, cria o cache a partir dela e apaga a configuração. O cache teve ~21 MB.
- Uso: `java -XX:AOTCache=app.aot -cp app.jar App`. Com o cache, 2.134 classes vêm de `source: shared objects file`, inclusive a classe da app; sem ele, nenhuma.
- Tempo total do processo: ~0,73 s sem cache, ~0,54 s com cache. O trabalho do `main` caiu de ~290 ms para ~130 ms.
- Com `-XX:+UseZGC` em runtime (o treino foi com o GC padrão), a JVM imprime `[warning][aot] Unable to use AOT cache.` e linhas `[error][aot]`, **continua sem o cache** (sai com sucesso) e volta ao tempo de quem não tem cache.

Efeito do JEP 515, medido com `-Xbatch -XX:+PrintCompilation` num método quente (treino com 200.000 chamadas, execuções curtas variando o número de chamadas):
- Sem cache: o C1 compila o método no **nível 3** (com profiling completo) e o C2 (nível 4) chega entre ~3.200 e ~3.400 chamadas.
- Com cache: o C1 compila no **nível 2** (profiling leve, porque o perfil já veio do treino) e o C2 chega entre ~2.000 e ~2.100 chamadas, cerca de **60%** das chamadas de quem não tem cache.
- O método continua começando interpretado; o limiar da primeira compilação do C1 não mudou de forma visível.

## 4. Abordagens consideradas

1. **Pista nova "Tradicional + AOT cache"** (escolhida). Fica lado a lado com a tradicional no modo Comparação, que é a peça central do visualizador; a diferença de build, start e aquecimento aparece sem o aluno precisar alternar nada.
2. **Interruptor "AOT cache" nas pistas de JVM existentes.** Menos código, mas esconde a comparação: o aluno vê um estado de cada vez, e o post não consegue mostrar antes e depois num único embed.
3. **Interruptor em todas as pistas, inclusive Quarkus JVM.** Mais fiel ao mundo real (o Quarkus também usa o AOT cache), mas mistura dois assuntos e dobra as combinações a explicar. Fica para depois, se o post pedir.

## 5. O que o usuário vê

### 5.1 Modo Comparação
Quando a pista nova está ligada, a ordem é: tradicional, **tradicional + AOT cache**, Quarkus JVM, native.

| Pista | Build | Execução |
|---|---|---|
| Tradicional + AOT cache | javac + AP + **treino** + **cria cache** | boot (classes do cache) → scan → reflection → monta DI (scan e reflection mais curtos; boot e DI inalterados) → interpretado → C1 → C2 → aquecido, mais cedo |

Cor e traço próprios no gráfico de requisições/s, distintos das três pistas atuais. Com o cache rejeitado, a barra de execução e a curva coincidem com as da tradicional, e o build continua mais longo.

### 5.2 Modo Mapa
- O seletor de pista ganha a opção nova.
- **Class loading**: as classes aparecem carregadas e ligadas logo no boot, marcadas como "vindo do cache"; a inicialização ainda acontece no primeiro uso, como hoje.
- **Execution engine**: os métodos com perfil do treino mostram que o perfil já veio do cache.
- Visão de build do **treino**: o que acontece no passo (a app roda, o JDK grava classes e perfis, o cache é criado) e o comando usado.

### 5.3 Ajustes e flags
- Ajuste novo **"AOT cache: aceito / rejeitado (GC diferente do treino)"**, só com efeito nessa pista; nas outras aparece como não se aplica, no mesmo estilo das flags que não valem na native.
- O painel de flags mostra, para a pista nova, `-XX:AOTCacheOutput` (build) e `-XX:AOTCache` (execução); com o cache rejeitado, mostra também o aviso que a JVM imprime.
- Embed: o `LaneId` novo vale em `lanes=` e `lane=`; o ajuste novo vira um parâmetro de URL.
- **Visível só quando pedida** (decisão do usuário): sem `lanes=`, o modo Comparação continua com as três pistas da v1; a pista nova entra por `lanes=` ou pelo seletor de pistas. Embeds existentes não mudam.

### 5.4 Textos e fontes
Legendas em PT e EN para os eventos novos (treino, criação do cache, classes do cache, cache rejeitado). Fontes: JEP 483 (classes carregadas e ligadas), JEP 514 (comando em um passo), JEP 515 (perfis de métodos), e a página do comando `java` do JDK 25 para as flags.

## 6. Regras do modelo (viram testes, como §6.5 da v1)

### 6.1 Build
- O build da pista nova é o da tradicional **mais** treino e criação do cache. É mais longo que o da tradicional e bem mais curto que o da native.
- O treino cresce com o tamanho da app (número de beans), como o resto do build.

### 6.2 Start
- Com o cache aceito, o tempo até "pronto" é **menor** que o da tradicional e **maior** que o do Quarkus JVM e o da native.
- O ganho vem de carregar e ligar classes: a parte de scan e reflection encolhe; o boot e a montagem de DI não mudam (o ganho medido fora do main foi pequeno, ~440→410 ms).

### 6.3 Aquecimento
- Os métodos quentes chegam ao C2 **antes** que na tradicional, e o pico é **o mesmo** (mesmo JIT).
- Mecanismo, conforme a medição de §3: métodos com perfil do treino passam pelo C1 no **nível 2**, em vez do 3, e o C2 chega com cerca de **60%** das chamadas que a tradicional precisa a partir dali. O nível 2 precisa de custo próprio no modelo, entre o 1 e o 3.
- Todos os métodos do cenário têm perfil, quentes e anônimos: o treino roda o mesmo tráfego da execução *(decisão minha)*.
- Flags de JIT valem na pista nova como valem na tradicional (núcleos, `TieredCompilation`, `TieredStopAtLevel`).

### 6.4 Cache rejeitado
- Execução idêntica à tradicional (mesmo tempo até pronto, mesma curva); build igual ao da pista com cache aceito; um evento de "cache rejeitado" no boot com o aviso da JVM.

### 6.5 Abrangência dos testes *(decisão minha)*
As ordens de §6.1 e §6.2 valem nos mesmos valores de parâmetros que os testes de §6.5 da v1 já percorrem; se as constantes atuais não permitirem, recalibra-se só as constantes da pista nova.

## 7. Onde encosta no código (para o plano)

- `LaneId` e as listas de pistas espalhadas em `simulate.ts`, `jit.ts`, `embed/params.ts`, `SettingsPanel.svelte`, `LaneSelector.svelte`, `CompareView.svelte`, `ThroughputChart.svelte`: uma fonte única de pistas evitaria repetir a lista mais uma vez (decisão do builder).
- `startup.ts` (`buildSteps`, `runSteps`, eventos `cl.load`), `jit.ts` (limiares), `constants.ts` (durações ilustrativas novas), `types.ts` (`EventKind` novos, `Params` com o ajuste novo).
- `ClassLoadingBlock.svelte`, bloco do engine, explicação e flags; `i18n/strings.ts`; cenário `orders` (legendas e fontes dos eventos novos).
- Testes unitários das regras de §6 e um e2e da pista nova no modo Comparação.

## 8. Deixado para quem construir

Nomes de eventos e de parâmetros, cor da pista (distinta das atuais também em traço, como as três de hoje), durações ilustrativas, o desenho da visão de build do treino, e se a lista de pistas vira uma fonte única.

## 9. Decisões tomadas por mim (Claude), sem confirmação explícita

- O ajuste de rejeição é um só (sim/não), com o motivo "GC diferente do treino", porque é o caso que medi e porque `Params` não tem GC. No desenho conversado eu tinha dito "trocar o JDK" e "ignora sem avisar"; a medição mostrou que a JVM avisa, e o caso do GC ficou no lugar.
- Todos os métodos têm perfil do treino (§6.3).
- O valor do ajuste fica na URL mesmo quando a pista nova não está à vista, e é ignorado pelas outras pistas.
- Abrangência dos testes (§6.5).
