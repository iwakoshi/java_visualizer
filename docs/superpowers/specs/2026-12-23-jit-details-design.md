# Detalhes do JIT — Design

Data: 2026-12-23 · Status: aprovado em 2026-12-23

Complementa os designs anteriores, em especial o da v1 (`2026-12-08`) e o de threads (`2026-12-23-threads-safepoints`). Tudo que este documento não muda continua valendo de lá: números ilustrativos, PT/EN, embed, motor determinístico.

## 1. Intenção e o porquê

É o item 4 do roteiro. Hoje o zoom do motor diz "inline de Item.price", "alocação eliminada" e "call site ficou polimórfico", sem mostrar o que foi embutido, qual objeto sumiu nem por que o C2 desistiu.

**Decisão do usuário:** os tipos de item **mudam a vazão** (caminho 1 do §4).

Leitura de Claude, não confirmada pelo usuário: o leitor deve sair com três ideias.
1. **Inlining é a otimização que abre as outras.** Sem ele, o iterador do `for` volta a ser alocado.
2. **O C2 aposta no que viu.** O deopt é a aposta desfeita, com um motivo que dá para ler no log.
3. **O terceiro tipo é o que custa.** Com dois, o C2 embute os dois. Com três, desiste e faz uma chamada virtual.

## 2. Objetivos, não-objetivos, anti-objetivos

**Objetivos**
- Ajuste "Tipos de item no pedido": 1, 2 ou 3.
- Ajuste "Inlining" ligado ou desligado (`-XX:-Inline`).
- Zoom do motor: árvore de inlining de `PriceCalculator.total()`, objeto eliminado e histórico de deopts com o motivo.
- Vazão que responde aos dois ajustes.
- Flags, textos PT/EN e fontes oficiais.

**Não-objetivos**
- Ajuste para desligar só a escape analysis. Aparece como texto.
- Peso do iterador no GC (§7.3).
- OSR, loop unrolling, vetorização, intrinsics.
- Descarte dos métodos que embutiram `total()`. Fica uma nota.
- Compilação passo a passo do código (caminho 3 do §4).
- Linha do tempo JFR (item 5). Os eventos só ganham o motivo que ela vai usar.

**Anti-objetivos**
- O laço 2,7× mais lento parecer a app 2,7× mais lenta. O laço é uma parte pequena da requisição, e a tela diz isso.
- Deopt parecer erro ou defeito. É o funcionamento normal do C2.
- Mudar os links e embeds já publicados que usam os padrões.
- Números ilustrativos parecerem medidos.

## 3. Fatos verificados (JDK 25)

**Medido em 2026-12-23** no Temurin 25.0.2, macOS, 8 CPUs, com uma cópia do cálculo de pedidos (5 itens por pedido, 3 milhões de chamadas por amostra). É um teste local curto, não um benchmark.

| Tipos vistos no laço | Padrão (3 repetições) | `-XX:-Inline` (3 repetições) |
|---|---|---|
| 1 | 8,3 a 8,5 ns · 0 B | 54 a 55 ns · 32 B |
| 2 | 10,7 a 10,9 ns · 0 B | 61 a 63 ns · 32 B |
| 3 | 29,1 a 29,7 ns · 0 B | 61 a 68 ns · 32 B |

Outras medidas, por chamada, em uma repetição: só com o C1, 68 a 92 ns e 32 B; com `-XX:-DoEscapeAnalysis`, 10, 13,5 e 31 ns, sempre com 32 B.

**Deopts, com as classes já carregadas no startup, como no cenário** (`-Xlog:deoptimization=debug`):

| Situação | Chega o 2º tipo | Chega o 3º tipo |
|---|---|---|
| Padrão | `class_check` | `bimorphic_or_optimized_type_check` |
| `-XX:-TieredCompilation` | `class_check` | `bimorphic_or_optimized_type_check` |
| `-XX:-Inline` | `class_check` | nenhum |
| `-XX:TieredStopAtLevel=1` | nenhum | nenhum |

- Se a classe nova só é **carregada** nessa hora, o motivo do primeiro é outro: a JVM marca o código para deopt porque a suposição sobre a hierarquia caiu. No cenário, as classes carregam no startup, então vale a tabela.
- Os métodos que embutiram `total()` também são descartados.

**Árvore real** (`-XX:+PrintInlining`), com o tamanho em bytes de bytecode:

```
PriceCalculator.total (48)
├ Order.items (5)                        accessor
├ ArrayList.iterator (9)                 inline (hot)
│ └ ArrayList$Itr.<init> (31)            inline (hot)
├ ArrayList$Itr.hasNext (20)             inline (hot)
├ ArrayList$Itr.next (66)                inline (hot)
│ └ checkForComodification (23)          inline (hot)
└ Item.price (11)                        inline (hot)
  com 2 tipos: também DiscountedItem.price (19) e, dentro dele, Item.price (11)
  com 3 tipos: não embute; chamada virtual
```

**Flags** (lidas com `-XX:+PrintFlagsFinal`): `Inline=true`, `DoEscapeAnalysis=true`, `EliminateAllocations=true`, `MaxInlineSize=35`, `FreqInlineSize=325` (nesta plataforma), `TypeProfileWidth=2`.

**Fontes**
- Os motivos `class_check` e `bimorphic` estão comentados em `deoptimization.hpp` (tag `jdk-25-ga`).
- [Melhorias de desempenho do HotSpot](https://docs.oracle.com/en/java/javase/25/vm/java-hotspot-virtual-machine-performance-enhancements.html): um objeto que não escapa é trocado por variáveis (scalar replacement). Não vai para a pilha.
- [Native Image](https://www.graalvm.org/latest/reference-manual/native-image/basics/): mundo fechado, com o código alcançável definido no build.
- As flags são documentadas na [página do comando java](https://docs.oracle.com/en/java/javase/25/docs/specs/man/java.html), lida só por um resumo automático.
- **Não lidas:** as páginas da wiki do OpenJDK sobre inlining e chamadas polimórficas (403). Essa parte se apoia nas medidas acima.

## 4. Abordagens consideradas

1. **Tipos mudam a vazão** (escolhida pelo usuário). Dois ajustes entram no motor, e o zoom explica o porquê. Ganha: o leitor muda algo e vê a consequência. Custa: mexe no motor.
2. **Só o raio X.** Árvore, objeto e motivos, sem ajustes. Mais simples, mas o leitor só observa.
3. **Código passo a passo.** Uma tela que transforma o método. Ótima para o blog, mas separada da simulação.

## 5. O que o usuário vê

### 5.1 Ajustes e URL
- **Tipos de item no pedido**: `types=1|2|3`, padrão 2, que é o comportamento de hoje.
  - 1: só `Item`.
  - 2: `DiscountedItem` aparece nos pedidos aos 40 s de execução.
  - 3: `GiftItem` aparece também, aos 80 s. O preço dele é sempre zero.
- **Inlining**: caixa marcada por padrão; desmarcada é `inline=0` e mostra `-XX:-Inline`.
- Os dois entram no link de compartilhar e no embed. Valor inválido cai no padrão.

### 5.2 Zoom do motor
Um painel novo, "O que o C2 fez com `PriceCalculator.total()`":

```
Árvore de inlining (C2)                    Objeto do for-each
total()  48 bytes                          ArrayList$Itr · 32 bytes
├ Order.items()           embutido         eliminado: virou variáveis
├ ArrayList.iterator()    embutido         0 bytes alocados por chamada
├ Itr.hasNext()           embutido
├ Itr.next()              embutido         Apostas desfeitas (deopts)
└ price()  2 tipos vistos                  40,0 s  chegou um DiscountedItem
  ├ Item.price()            embutido               class_check
  └ DiscountedItem.price()  embutido
```

- **Antes do C2:** o painel diz que `total()` ainda não chegou ao tier 4 e que a árvore aparece quando chegar. Só com o C1 (`stopAt=1`), diz que o C2 não roda.
- **Com 3 tipos:** `price()` vira "chamada virtual: 3 tipos, o C2 guarda perfil de 2".
- **Sem inlining:** todas as linhas viram "chamada", e o objeto passa a "alocado: 32 bytes por chamada, ≈ N MB/s", com a nota de que isso é pouco perto dos 20 KB por requisição do modelo.
- **Motivo do deopt:** uma frase simples e, ao lado, o nome que aparece no log do HotSpot.
- **Logo depois do deopt:** a árvore some e o painel mostra que `total()` voltou ao interpretador, até o C2 compilar de novo.
- **Tipos vistos** aparecem separados do histórico de deopts, porque um tipo pode chegar sem causar deopt. Com 1 CPU ou carga baixa, o C2 pode não ter recompilado `total()` aos 80 s. O painel então diz: "o 3º tipo chegou antes de o C2 recompilar: não havia aposta para desfazer".
- Os selos atuais de inline e escape analysis na lista de contadores dão lugar a este painel. O texto fixo "call site ficou polimórfico" passa a mostrar o motivo de cada deopt.
- Na pista native, o zoom do motor continua como hoje, com uma frase: não há apostas em runtime, porque o build já conhece todas as classes.

### 5.3 Gráfico de comparação
- Com 3 tipos, a capacidade das pistas JVM cai aos 80 s, com o deopt, recupera uma parte enquanto `total()` é recompilado e se estabiliza cerca de 13% abaixo da de antes.
- Sem inlining, ela aquece até um nível cerca de 58% menor. Nos ajustes padrão, a native passa à frente.
- As porcentagens valem com folga de CPU. Com carga perto do limite, a diferença é menor, porque a app mais lenta também aloca menos e pausa menos. Por isso os textos dizem "cerca de" e não prometem a ordem das pistas.
- Uma linha de texto explica, só quando o ajuste não é o padrão:
  - 3 tipos: "o laço de preços fica cerca de 2,7× mais caro, mas é só uma parte pequena de cada requisição".
  - sem inlining: "sem inlining, o código do C2 perde a maior parte do ganho".
- Com espera por requisição e threads de plataforma, o pool pode esconder a diferença. O texto do teto já explica isso.

### 5.4 Outros lugares
- **Código-fonte e carregamento de classes:** `GiftItem` só existe na app com `types=3`.
- **Flags:** `Inline` e `TypeProfileWidth=2`, com a regra "o perfil guarda até 2 tipos por chamada".
- **Legendas dos eventos:** `jit.deopt` ganha um texto por motivo.

### 5.5 Notas
- "Quem embutiu `total()` também é descartado. Aqui mostramos só `total()`."
- "Veja no seu programa: `-Xlog:deoptimization=debug` mostra os deopts; `-XX:+UnlockDiagnosticVMOptions -XX:+PrintInlining` mostra a árvore."

## 6. Regras do modelo (viram testes)

*Nas regras 5 a 8, "custo" é o tempo de CPU por requisição (`cpuUs`) com `total()` de volta ao tier 4. A vazão não serve para uma comparação exata: o deopt desloca as pausas de GC seguintes.*

1. **Compatibilidade:** com `types=2` e inlining ligado, amostras, eventos, durações e resumos são idênticos aos de hoje, exceto pelo campo novo `reason` nos eventos de deopt e pela correção da regra 4, que não afeta os padrões.
2. **Quantidade de deopts:** com o C2 já compilado antes de cada chegada, `types` 1, 2 e 3 dão 0, 1 e 2 deopts de `total()`.
3. **Motivos:** o do segundo tipo é `class_check`; o do terceiro, `bimorphic_or_optimized_type_check`. Sem inlining, só acontece o primeiro. Com `stopAt=1`, nenhum.
4. **Aposta só cai se foi feita:** um código do C2 pronto depois da chegada de um tipo já o conhece, e não sofre deopt por ele. Hoje, com carga baixa (`load=100`), o motor faz um deopt no mesmo instante da compilação. Isso é corrigido.
5. **1 e 2 tipos empatam:** o custo é igual.
6. **Terceiro tipo custa:** com inlining, o custo sobe de 67 para cerca de 77 µs. Nos ajustes padrão, a vazão média de 100 a 120 s fica entre 10% e 16% abaixo da de 2 tipos. Depois da chegada do terceiro tipo, o custo nunca aumenta quando o C2 termina de recompilar `total()`.
7. **Sem inlining, os tipos empatam:** o custo é igual com 1, 2 e 3 tipos.
8. **Ordem dos custos:** com 1 ou 2 tipos, por chamada, C2 com inlining < C2 sem inlining < C1 < interpretador. Com 3 tipos, a requisição inteira ainda custa menos com inlining do que sem.
9. **Native não muda** com `types` nem com `inline`.
10. **Objeto eliminado** se, e somente se, `total()` está no tier 4 com inlining ligado, com qualquer número de tipos.
11. **Eventos de inlining coerentes com o painel:** sem inlining não há `jit.inline` nem `escapeAnalysis`. Quando o C2 compila `total()` já com 3 tipos, não há `jit.inline` de `Item.price`, mas `escapeAnalysis` continua. Com `types=2`, os eventos ficam como hoje, e a árvore do painel vem dos ajustes e dos tipos conhecidos na compilação, não dos eventos.
12. **Determinismo:** mesmos parâmetros e mesmo `t` dão o mesmo estado.

## 7. Decisões de Claude (para o usuário conferir)

1. **Laço 2,7× mais caro com 3 tipos.** É a razão medida entre 3 e 2 tipos (29,4 ÷ 10,8). Vale só para `total()` e as 5 chamadas de `price()`, que somam 6 dos 67 µs de uma requisição aquecida. Daí os 13%. `price()` fica mais caro assim que o terceiro tipo chega, em qualquer tier; `total()`, só no código do C2. É uma simplificação: na medida, o código do C1 custou o mesmo com 2 e com 3 tipos. Sem ela, a app pareceria piorar quando o C2 termina, porque o modelo aproxima o C1 do C2 mais do que a realidade.
2. **1 e 2 tipos com o mesmo custo.** A diferença medida, de uns 2 ns por chamada, some numa requisição de 67 µs, e a regra 1 pede isso.
3. **O GC não reage ao iterador.** Prometi que reagiria, mas são 32 bytes contra 20 KB por requisição. Fingir um efeito seria errado. O GC só muda quando a vazão atendida muda.
4. **Sem inlining, todo o código do C2 custa 2,4×.** A flag vale para a app inteira, mas só medi o laço. O valor fica entre o C2 (1) e o C1 (3) do modelo, na mesma posição relativa da medida. No laço isolado, a diferença medida é maior que essa. É o número menos seguro deste documento.
5. **O custo do C1 não muda sem inlining,** embora a flag também o afete.
6. **Native com custo fixo.** Sem JIT não há aposta nem deopt. Mais tipos também poderiam custar algo lá, mas não medi.
7. **Depois do deopt, o método recomeça do zero,** como hoje. No teste real, o C2 às vezes recompilou direto, em poucos milissegundos. O modelo exagera a recuperação para ela ser visível, e o painel avisa que a duração é ilustrativa.
8. **`GiftItem` só entra na app com 3 tipos.** Se entrasse sempre, mudaria o carregamento de classes de todos os links.
9. **Correção com carga baixa (regra 4).** Links com `load` baixo ou com muitos beans podem mudar. É um defeito, e o resultado novo é o certo.

10. **Os tipos chegam sempre aos 40 e aos 80 s.** Com 1 CPU ou carga baixa, o segundo deopt pode não acontecer. Preferi explicar isso no painel a mudar os tempos ou a fila do C2, o que mudaria os links atuais.

Os ajustes das regras 5 a 8 e 11, do formato da curva e do item 10 vieram da revisão independente do documento, que testou o texto contra o motor atual.

**Fica com quem constrói:** o desenho exato do painel e da árvore em telas estreitas; como `GiftItem` entra no conteúdo gerado; nomes de arquivos e componentes.

## 8. Verificação

- Testes de unidade para as regras do §6, com a saída de hoje congelada antes de mexer no motor.
- Testes de componente para os ajustes, a árvore com 1, 2 e 3 tipos e sem inlining, o objeto, o histórico de deopts e os textos do gráfico.
- E2E com `?mode=map&zoom=jit&lane=traditional&types=3&t=36` e com a comparação em `types=3` e em `inline=0`.
- Conferência visual em desktop e em 375 px, em PT e EN, sem erros no console e com movimento reduzido.
- Testes, `svelte-check`, build e e2e verdes antes da mesclagem.
