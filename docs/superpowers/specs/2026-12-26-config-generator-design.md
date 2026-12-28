# Gerador de configuração — Design

Data: 2026-12-26 · Status: aprovado em 2026-12-26

Reaproveita o modelo de flags de `src/flags/rules.ts`. O visualizador em si só ganha um link.

## 1. Intenção e o porquê

O usuário pediu "algo também para inputar dados e gerar a melhor config para helm, kubernetes, server bare metal, etc". É o item seguinte do roteiro.

Leitura de Claude, não confirmada: o leitor entende a JVM no visualizador e sai com um arquivo que pode testar no próprio projeto, sabendo o motivo de cada valor.

**Decisões do usuário**
- Aceitar **medições opcionais** da app real.
- Ficar em **página própria**, no mesmo site.

**O limite que molda tudo:** a vazão e as pausas da simulação são ilustrativas e nunca entram na conta. A página entrega um **ponto de partida explicado**, não "a melhor configuração".

## 2. Objetivos, não-objetivos, anti-objetivos

**Objetivos**
- Entrada curta, com resultado imediato, sem botão "gerar".
- Saída copiável para Kubernetes, Helm e systemd.
- Cada valor com motivo, origem e fonte. PT e EN, celular e embed.

**Não-objetivos**
- Número de réplicas, HPA, probes, Ingress, Service e segurança do pod.
- Escolher a CPU pela carga em req/s: exigiria medir a app.
- Outras versões do JDK (o modelo é o 25), outras JVMs, Docker Compose, Terraform.
- Ler arquivos da pessoa (`values.yaml`, `.jfr`, logs).

**Anti-objetivos**
- Prometer desempenho ou esconder que um valor é só recomendação nossa.
- Gerar um arquivo que não sobe.
- Enviar as medições a qualquer servidor ou colocá-las num link sem aviso.

## 3. Abordagens

| | Como é | Prós e contras |
| --- | --- | --- |
| **Página própria (escolhida)** | `config.html`, com as mesmas regras do visualizador | Separa o didático do que se usa. É mais uma página para manter |
| Quarto modo | Ao lado de Mapa, Comparar e Linha do tempo | Mistura números ilustrativos com configuração de produção; tocar e velocidade não fazem sentido |
| Botão "Exportar" | Transforma os ajustes atuais em arquivos | Mais rápido, sem lugar para medições nem explicações |

## 4. Entrada

| Campo | Valores | Padrão |
| --- | --- | --- |
| Tipo de app | JVM (JDK 25) ou executável native | JVM |
| CPU | 0,25 a 64, de 0,25 em 0,25 | 2 |
| Limitar CPU | sim ou não | sim |
| Memória disponível (MiB) | 512 a 65536 na JVM; 128 a 65536 na native | 2048 |
| Prioridade | equilíbrio, vazão, latência, pouca memória | equilíbrio |
| Muita espera por banco ou rede | sim ou não | não |
| *Opcional:* heap vivo depois de um GC completo (MiB) | 1 a 65536 | vazio |
| *Opcional:* pico de memória fora do heap (MiB) | 1 a 65536 | vazio |

- "Equilíbrio" é um acréscimo meu às três prioridades que citei antes: sem ele, a pessoa sem exigência especial teria de escolher um extremo.
- Cada medição tem uma ajuda curta de como obtê-la. Na JVM, o heap vivo sai de `jcmd <pid> GC.run` seguido de `jcmd <pid> GC.heap_info`, com o aviso de que isso pausa a app. A memória fora do heap sai de `jcmd <pid> VM.native_memory summary scale=MB`: o total comprometido menos o do Java Heap. A app precisa subir com `-XX:NativeMemoryTracking=summary`. Na native, vale a memória máxima do processo inteiro, que já inclui o heap: é segura, mas pode pedir bem mais memória que o necessário. (Corrigido na construção: processo menos heap comprometido dá número negativo, porque heap comprometido e nunca tocado não ocupa memória.)
- Valor inválido mostra o erro no campo, e a saída anterior some. Nunca fica na tela um arquivo que não corresponde à entrada.

## 5. Regras

Valores em MiB. `cpus = máx(1, ⌈CPU⌉)`, igual ao que a JVM calcula com a cota.

### 5.1 Memória

1. **Reserva fora do heap**
   - Com medição: `⌈medido × 1,2⌉`, com piso de 128 na JVM e 64 na native. Abaixo do piso, usa o piso, marca a origem como recomendação nossa e avisa (acrescentado na construção: sem piso, uma medição errada geraria um limite em que o processo não vive).
   - Sem medição, JVM: `máx(256, heap / 3)`, ou seja, 25% do total.
   - Sem medição, native: `máx(64, heap / 4)`, ou seja, 20% do total, próximo do padrão da native image (heap de 80%).
2. **Heap máximo que cabe:** memória disponível menos a reserva, arredondado para baixo em múltiplos de 16.
3. **Sem heap vivo medido:** o heap é o máximo que cabe, e o limite é a memória disponível.
4. **Com heap vivo medido:** o heap desejado é o vivo vezes um fator, arredondado para cima em múltiplos de 16. O fator é 4 para vazão e latência, 3 para equilíbrio e 2 para pouca memória.
   - Se cabe, o heap é o desejado, e o limite recomendado é `heap + reserva` arredondado para cima em 64, sem passar do disponível.
   - Se não cabe, usa o máximo que cabe, o limite é o disponível, e um aviso diz quanta memória faltaria.
5. **Não gera arquivo** quando o heap que cabe é menor que 64 ou não passa do heap vivo. A tela diz o motivo e a memória mínima: a que dá um heap de 1,5 vez o vivo (ou de 64, sem medição) mais a reserva.

Os fatores e as folgas são **recomendação nossa** e aparecem assim. Exemplos que viram testes:

| Entrada (JVM, 2 CPUs, equilíbrio) | Heap | Limite |
| --- | --- | --- |
| 2048 | 1536 | 2048 |
| 512 | 256 | 512 |
| 2048, vivo 200, fora do heap 220 | 608 | 896 |

### 5.2 Coletor

| Caso | Coletor | Origem |
| --- | --- | --- |
| Native | Serial, sem flag | padrão da native image |
| 1 CPU, qualquer prioridade | Serial | guia de GC da Oracle |
| Pouca memória | Serial | recomendação nossa |
| Vazão | Parallel | guia da Oracle |
| Latência, heap ≥ 2048 | ZGC | guia da Oracle; o corte de 2048 é nosso |
| Latência, heap menor | G1, com o motivo | recomendação nossa |
| Equilíbrio | G1 | guia da Oracle |

### 5.3 Opções geradas

- **JVM:** `-Xmx`, a flag do coletor e `-XX:+ExitOnOutOfMemoryError`.
- **Sem limite de CPU:** também `-XX:ActiveProcessorCount`, porque a JVM ignora `requests.cpu` e veria todos os núcleos da máquina.
- **Native:** `-Xmx` e `-XX:+ExitOnOutOfMemoryError` (incluída em 27/12/2026, depois do teste com um executável do GraalVM 25).

**Por que `-Xmx` e não `MaxRAMPercentage`:** o valor é o mesmo nas três saídas, funciona na JVM e na native, e vence a porcentagem que algumas imagens base já definem. Em memória pequena a JVM ignora `MaxRAMPercentage` e usa `MinRAMPercentage`, o que surpreende. O custo é que quem mudar o limite precisa refazer o `-Xmx`; um comentário no arquivo diz isso.

### 5.4 Avisos

Só aparecem quando se aplicam:
- **Coletor já definido na imagem:** se a imagem base ou o comando já escolhe outro coletor, a JVM não inicia ("Multiple garbage collectors selected"). Sempre aparece no Kubernetes e no Helm para JVM, junto com outro aviso: um `-Xmx` no comando da imagem ou em `JDK_JAVA_OPTIONS` vence o de `JAVA_TOOL_OPTIONS`.
- **Heap vivo apertado:** heap menor que 1,5 vez o vivo faz o GC rodar o tempo todo.
- **Medição fora do heap abaixo do piso:** diz a reserva usada e pede para conferir.
- **1 CPU:** GC, JIT e app disputam o mesmo núcleo. Com prioridade latência, diz também que o Serial para a app durante a coleta.
- **CPU menor que 1, com limite:** a JVM vê 1 CPU, mas o limite freia o processo, sobretudo na partida.
- **Serial com heap acima de 4096:** pausas longas.
- **ZGC:** usa mais memória que os outros. Se o heap vivo foi medido com outro coletor, convém medir de novo.
- **Sem medições:** a memória saiu de regra geral.
- **Muita espera:** sugere threads virtuais, com a opção do Spring Boot e a anotação do Quarkus. Não entra nos arquivos, porque depende do framework.

## 6. Saída

Três abas, com um arquivo cada, comentários curtos no idioma da tela e botão de copiar:

1. **Kubernetes:** `Deployment` mínimo, com `requests` e `limits`. A memória pedida é igual ao limite. Sem limite de CPU, `limits.cpu` não aparece. Na JVM as opções vão em `JAVA_TOOL_OPTIONS`; na native, em `args`.
2. **Helm:** trecho de `values.yaml` com `resources` e `env` (ou `args`). O modelo de `helm create` usa `resources`, mas não `env` nem `args`; por isso a aba mostra também as linhas a incluir em `deployment.yaml`.
3. **Servidor (systemd):** unidade com `ExecStart`, `MemoryMax`, `CPUQuota` (só com limite de CPU) `Restart=on-failure` e `SuccessExitStatus=143`, o código de saída de uma parada normal.

Nome, imagem e caminhos são marcadores fixos e evidentes (`minha-app`, `registry.example.com/minha-app:1.0.0`), citados numa linha acima do arquivo. Na native, um aviso lembra que `args` substitui o `CMD` da imagem.

## 7. Tela

```
┌ Gerador de configuração        PT EN   Abrir o visualizador ┐
│ ENTRADA              │ RESULTADO                            │
│ Tipo  [JVM][Native]  │ Heap 1536  Reserva 512  Limite 2048  │
│ CPU 2   [x] limitar  │ ⚠ avisos                             │
│ Memória 2048 MiB     │ [Kubernetes][Helm][Servidor]  Copiar │
│ Prioridade [...]     │ apiVersion: apps/v1 ...              │
│ > Medi minha app     │ POR QUE ESTES VALORES                │
│                      │ -Xmx1536m   recomendação nossa       │
│                      │ UseG1GC     guia da Oracle ↗         │
└ Ponto de partida, não benchmark · modelo: JDK 25 ───────────┘
```

- No celular, a entrada fica acima do resultado. A página não alarga a 360 px; só o bloco de código rola para o lado.
- Cada linha de "Por que" mostra a origem: **regra da JVM**, **medição sua**, **guia oficial** ou **recomendação nossa**.
- **Ver na simulação:** abre o visualizador na pista tradicional ou native com CPU, coletor e a memória mais próxima entre 1, 2, 4, 8 e 16 GB. A tela avisa que é aproximação e que a simulação usa heap de 25%.
- **Link para compartilhar:** leva só recursos e preferências. As medições ficam de fora, e o botão diz isso.
- O visualizador completo ganha o link "Gerar configuração". No embed ele não aparece.
- A página aceita recursos e preferências pela URL, para embutir num post, mas não as medições. Ela informa sua altura como o embed atual.

## 8. Construção

- `src/config/model.ts`: entrada → resultado (heap, reserva, limite, coletor, opções, avisos, motivos). Função pura; reaproveita `activeProcessorCount`.
- `src/config/outputs.ts`: resultado → texto de cada arquivo. Função pura.
- `src/ui/config/`: a página. `config.html` vira a terceira entrada do Vite.
- Sem dependência nova na página. Um leitor de YAML pode entrar só nos testes.

## 9. Testes

- Exemplos de §5.1, cada linha de §5.2 e cada aviso, aparecendo e não aparecendo.
- Varredura das entradas: `heap + reserva ≤ limite ≤ disponível`, heap sempre acima do vivo, e nenhum `NaN` ou número quebrado nos arquivos.
- Os YAML são lidos por um parser, e os recursos conferem com o resultado.
- As opções da JVM geradas iniciam um JDK 25 real, conferidas à mão antes da entrega.
- No navegador: 360 px, PT/EN, copiar, erro de campo e link sem medições.

## 10. Conferido e não conferido

**Conferido em 2026-12-26**
- No Temurin 25.0.2: `JAVA_TOOL_OPTIONS` com um coletor e a linha de comando com outro impedem a JVM de iniciar; `-Xmx` vence `MaxRAMPercentage`; com 1 CPU o padrão é o Serial; com 200 MB de memória o heap padrão é de 100 MB, não 50.
- Um servidor HTTP mínimo, com `-Xmx512m` e 2 CPUs, usou 101 MB fora do heap com G1, 60 com Serial e 64 com ZGC (memória nativa rastreada pela JVM, no macOS). Daí o piso de 128 na JVM.
- Nas fontes: cálculo de CPU pela cota (`cgroupUtil_linux.cpp`), `MinRAMPercentage` (`arguments.cpp`), guia de coletores da Oracle, heap de 80% na native com Serial (GraalVM), `resources` sem `env` no modelo do Helm, `CPUQuota` relativo a uma CPU (systemd).

**Não conferido**
- A JVM enxergar os limites do systemd numa máquina Linux. O código do JDK procura limites acima do próprio cgroup, mas não rodei.
- Os arquivos num cluster, no Helm ou no systemd de verdade. Aqui não há `helm`, `systemd` nem `native-image`, e o Docker está parado.

Se isso continuar sem teste na entrega, o README dirá.
