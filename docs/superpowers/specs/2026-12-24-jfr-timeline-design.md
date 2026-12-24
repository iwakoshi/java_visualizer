# Linha do tempo no estilo JFR — Design

Data: 2026-12-24 · Status: aprovado em 2026-12-24

Complementa os designs anteriores. O que este documento não muda continua valendo de lá: números ilustrativos, PT/EN, embed, motor determinístico.

## 1. Intenção e o porquê

É o item 5 do roteiro, pedido explicitamente pelo usuário: GC, compilação e safepoints no mesmo eixo.

**Decisão do usuário:** a linha do tempo é um **modo próprio**, ao lado de Mapa e Comparar.

Leitura de Claude, não confirmada pelo usuário: o leitor deve sair com três ideias.
1. **Os eventos se explicam uns aos outros.** Um deopt aos 40 s é seguido de uma compilação do C2. Uma pausa para a app inteira.
2. **Uma pausa tem partes.** As threads chegam ao safepoint e só então o GC trabalha.
3. **Uma gravação não mostra tudo.** O JFR descarta eventos abaixo de um limite. Não ver uma compilação na gravação não quer dizer que ela não aconteceu.

## 2. Objetivos, não-objetivos, anti-objetivos

**Objetivos**
- Modo "Linha do tempo", com uma pista por vez, visão geral e janela ampliada.
- Detalhe de cada evento, com o nome dele no JFR e um atalho para o mapa.
- Filtro "O que o JFR gravaria": tudo, `default` ou `profile`.
- Link direto e embed, textos PT/EN e fontes oficiais.

**Não-objetivos**
- Abrir arquivos `.jfr` do leitor ou exportar um.
- Imitar a interface do JDK Mission Control.
- Amostras de CPU, alocação, locks e threads virtuais presas.
- Comparar pistas neste modo. Isso continua no Comparar.
- Gravar o build. O JFR grava a JVM em execução.

**Anti-objetivos**
- Parecer uma gravação real. O aviso de números ilustrativos continua visível.
- Um evento sumir sem explicação quando o filtro muda.
- Mudar os links e embeds já publicados.

## 3. Fatos verificados (JDK 25)

**Limites** em `default.jfc` e `profile.jfc` (tag `jdk-25-ga`):

| Evento | `default` | `profile` |
|---|---|---|
| `jdk.GCPhasePause` | grava, 0 ms | grava, 0 ms |
| `jdk.GCPhaseConcurrent` | grava, 0 ms | grava, 0 ms |
| `jdk.ZAllocationStall` | grava, 0 ms | grava, 0 ms |
| `jdk.Deoptimization` | grava, sem duração | grava, sem duração |
| `jdk.Compilation` | só ≥ 1000 ms | só ≥ 100 ms |
| `jdk.SafepointBegin` | só ≥ 10 ms | grava, 0 ms |
| `jdk.ClassLoad` | desligado | desligado |
| `jdk.CompilerInlining` | desligado | desligado |

**Medido em 2026-12-24** no Temurin 25.0.2, macOS, com um programa pequeno de 6 s que recebe um 2º e um 3º tipo. Uma execução de cada, com heap de 256 MB; não é um benchmark.

| Eventos gravados | `default` | `profile` | limites zerados à mão |
|---|---|---|---|
| `GCPhasePause` | 59 | 60 | 64 |
| `Compilation` | 0 | 0 | 60 |
| `SafepointBegin` | 0 | 64 | 72 |
| `Deoptimization` | 21 | 21 | 21 |

- Os motivos aparecem no JFR com o mesmo nome do log: `class_check` e `bimorphic_or_optimized_type_check`.
- `jdk.SafepointBegin` mede só a **chegada** das threads (0,003 ms no exemplo), não a pausa inteira.
- O evento de compilação começa quando o compilador pega o método (`compileBroker.cpp`). A fila não conta.
- Com ZGC, os ciclos concorrentes aparecem como `jdk.GCPhaseConcurrent`. Um ciclo real tem várias fases e três pausas curtas; o modelo mostra uma de cada.
- O limite muda na linha de comando: `-XX:StartFlightRecording:settings=default,jdk.Compilation#threshold=0ms` funcionou.
- **Native Image:** o JFR precisa de `--enable-monitoring=jfr` no build. A [documentação](https://github.com/oracle/graal/blob/master/docs/reference-manual/native-image/JFR.md) lista `GCPhasePause` (com o Serial GC) e `SafepointBegin`. Não testei.

**No modelo atual**, pista tradicional: com os padrões, 17 coletas e 128 compilações, de 50 ms no C1 e 400 ms no C2. Entre o pedido e o fim, uma compilação chega a levar 9,4 s, quase tudo fila. Com 100 mil req/s são cerca de 750 coletas, e com 32 CPUs, 1.850.

## 4. Abordagens consideradas

1. **Modo próprio** (escolhida pelo usuário). Tem espaço para o detalhe e link direto. Custa uma tela nova.
2. **Faixa no mapa.** Liga evento e animação, mas cabe pouco detalhe e aumenta a altura no celular e nos embeds.
3. **Dentro do Comparar.** Facilita comparar pistas, mas quatro delas carregam a tela.

## 5. O que o usuário vê

### 5.1 Tela

```
[Tradicional] [Trad. + AOT] [Quarkus JVM] [Native]     Gravar: (Tudo) default profile
Visão geral   0 s ▁▃▆██████[██]███████████ 120 s       Janela: 2 s (10 s) 30 s
              40 s ────────────│──────────── 50 s
App parada         ▌           │        ▌
GC                 ■           │        ■
GC concorrente                 │
C1                 ▬           │
C2                 ▬▬▬▬        │
Deopt              ◆           │
Classes                        │
◀ anterior   40,0 s · Descarte de código (deopt)   próximo ▶
jdk.Deoptimization · PriceCalculator.total · class_check
"Chegou um DiscountedItem..."                      [Ver no mapa]
No default: 18 eventos gravados, 156 de fora
```

- **Visão geral:** a curva de vazão da pista na escala do Comparar (partida ampliada), com marcas de GC e deopts, o início "pronta" e um retângulo da janela. Clicar ou arrastar muda o tempo.
- **Janela:** 2, 10 (padrão) ou 30 s de execução, em escala linear. O cursor anda dentro dela, e a janela vira de página quando ele chega ao fim. Assim o conteúdo não desliza o tempo todo.
- **Linhas:** as da pista. Na native só aparecem App parada e GC, com uma frase dizendo por quê. Uma linha sem eventos na janela continua no lugar, vazia.
- **App parada** mostra a chegada ao safepoint em outra cor, seguida da parada. A linha **GC** começa quando a chegada termina. Um allocation stall do ZGC aparece em App parada, com cor e nome próprios.
- **C1 e C2:** barras do início ao fim da compilação, uma faixa por thread. A fila aparece no detalhe.
- **Marcas muito curtas** têm largura mínima visível, e o detalhe mostra a duração real. Marcas demais no mesmo lugar viram um grupo com a contagem.
- **Durante o build**, a janela fica nos primeiros segundos, vazia, com "A gravação começa quando a app inicia".

### 5.2 Detalhe do evento
- Clicar numa marca pausa, leva o tempo até ela e abre o detalhe. Clicar perto escolhe a mais próxima. Sem clique, o detalhe mostra o evento mais recente.
- Traz o nome do evento no JFR, início, duração, dados próprios e uma frase simples.
  - **Pausa:** "parada de 9,7 ms = 0,2 chegando + 9,5 de GC", MB liberados e threads.
  - **Compilação:** método, tier, tempo na fila, tempo compilando e o que foi embutido.
  - **Deopt:** o motivo, com as frases que já existem.
- **Ver no mapa** abre o mapa da pista no mesmo instante: memória para GC, processador para safepoint, motor para compilação e deopt, e classes para carga. O mapa mostra só uma amostra das pausas, então a pausa pode não estar na tela; o botão avisa.
- **Anterior** e **próximo** andam pelos eventos da pista e funcionam com o teclado.

### 5.3 Filtro "O que o JFR gravaria"
- **Tudo** (padrão): todas as marcas cheias.
- **`default`** e **`profile`**: o que não seria gravado vira só um contorno, sem sumir. O detalhe diz o motivo: "não gravado: levou 400 ms, e o limite é 1000 ms" ou "não gravado: evento desligado nesta configuração".
- Uma linha conta quantos eventos entram e quantos ficam de fora na execução inteira.
- Abaixo, o comando para gravar na app do leitor, conforme a escolha. Em "Tudo", ele inclui os limites zerados e os eventos desligados. Na native, a nota sobre `--enable-monitoring=jfr`.

### 5.4 URL
- `mode=timeline`, com `lane` e `t` como hoje.
- `win=2|10|30` (padrão 10) e `rec=all|default|profile` (padrão `all`). Valor inválido cai no padrão.
- Os três entram no compartilhar, no embed e no web component.
- Acréscimo da implementação: `ev` (índice do evento clicado) também vai no link, porque várias compilações podem começar no mesmo instante e `t` sozinho não diz qual era. Só vale se esse evento começa em `t`.

## 6. Regras do modelo (viram testes)

1. **Compatibilidade:** eventos e amostras de hoje não mudam. As compilações entram num campo novo da pista, com método, tier, thread, entrada na fila, início e fim.
2. **Uma compilação por fim:** cada `jit.compiled` tem exatamente um registro que termina no mesmo instante. Fila ≤ início < fim, e a duração é a do modelo para aquele compilador.
3. **Uma thread, um trabalho:** compilações da mesma thread nunca se sobrepõem.
4. **Compilação inacabada** no fim da execução não aparece, como numa gravação real.
5. **Pausa em partes:** chegada + GC = duração de hoje. O resumo do Comparar não muda. Stall não tem chegada.
6. **Limites do §3:** um evento é gravado se está ligado e dura pelo menos o limite. Safepoint compara só a chegada.
7. **Exemplos fixos:** na pista tradicional com os padrões, são 174 eventos (17 chegadas, 17 pausas, 128 compilações, 1 deopt e 11 classes). `default` grava 18: as pausas e o deopt. `profile` grava também as chegadas e as compilações do C2 (400 ms), mas não as do C1 (50 ms). Com `cores=1`, `default` grava as do C2 (1200 ms) e não as do C1 (150 ms); `profile` grava as duas.
8. **Contagem fecha:** gravados + de fora = total do modo "Tudo".
9. **Janela:** contém sempre o instante atual. No fim da execução mostra a última página, não uma vazia.
10. **Nada se perde no agrupamento:** a soma dos grupos é igual ao número de eventos da janela.
11. **Determinismo:** mesmos parâmetros e mesmo `t` dão a mesma tela.

## 7. Decisões de Claude (para o usuário conferir)

1. **Uma pista por vez.** É o que uma gravação real contém: um processo.
2. **Uma pausa conta dois eventos**, `SafepointBegin` e `GCPhasePause`, como no JFR. Por isso o total é maior que o número de coletas.
3. **Só o que tem par no JFR vira marca.** As fases da partida (varredura, reflexão, injeção) aparecem como fundo da visão geral, sem nome de evento.
4. **Inlining fica no detalhe da compilação.** Ele também está desligado nas duas configurações, e a contagem não o inclui.
5. **"De fora" vira contorno, não some.** Assim o leitor vê o que a gravação esconde.
6. **Janela em páginas,** e não com o cursor fixo no centro. Tem menos movimento e respeita quem prefere animação reduzida.
7. **O padrão do site continua sendo o Comparar.** O tour ganha só uma menção ao modo novo no passo da barra.
8. **O stall é um evento por parada.** No JFR real há um para cada thread que esperou. O detalhe avisa.

**Fica com quem constrói:** cores e formas (distinguíveis sem depender só da cor), desenho das faixas com muitas threads de compilação, ponto em que as marcas se agrupam, arranjo no celular e nomes de arquivos.

## 8. Verificação

- Testes de unidade para as regras do §6. Os testes de saída congelada das fases 3 e 4 continuam passando sem mudança.
- Testes de componente: linhas por pista, clique, anterior/próximo, filtro, contagem, build, native e textos PT/EN.
- E2E com `?mode=timeline&lane=traditional&t=21.6`, com `rec=default` e com a ida ao mapa.
- Peso: 32 CPUs com 100 mil req/s, e 1 GB com 100 mil req/s, sem travar a reprodução.
- Conferência visual em desktop e em 375 px, em PT e EN, com movimento reduzido e sem erros no console.
- Testes, `svelte-check`, build e e2e verdes antes da mesclagem.
