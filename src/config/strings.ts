// Texts of the configuration page. Apart from UI_STRINGS so that the web component does not carry them.
// {name} is a value; text between backticks is code (see CodeText.svelte).
import type { Lang, Localized } from '../i18n/types';

export const CONFIG_STRINGS = {
  'title': { pt: 'Gerador de configuração', en: 'Configuration generator' },
  'note': { pt: 'Ponto de partida, não benchmark · modelo: JDK 25', en: 'A starting point, not a benchmark · model: JDK 25' },
  'private': { pt: 'Tudo é calculado no seu navegador. Nada é enviado.', en: 'Everything is computed in your browser. Nothing is sent.' },
  'lang': { pt: 'Idioma', en: 'Language' },

  'form': { pt: 'Entrada', en: 'Input' },
  'app': { pt: 'Tipo de app', en: 'Type of app' },
  'app.jvm': { pt: 'JVM (JDK 25)', en: 'JVM (JDK 25)' },
  'app.native': { pt: 'Executável native', en: 'Native executable' },
  'cpu': { pt: 'CPU', en: 'CPU' },
  'limitCpu': { pt: 'Limitar CPU', en: 'Limit CPU' },
  'memMb': { pt: 'Memória disponível (MiB)', en: 'Available memory (MiB)' },
  'priority': { pt: 'Prioridade', en: 'Priority' },
  'priority.balanced': { pt: 'Equilíbrio', en: 'Balance' },
  'priority.throughput': { pt: 'Vazão', en: 'Throughput' },
  'priority.latency': { pt: 'Latência', en: 'Latency' },
  'priority.footprint': { pt: 'Pouca memória', en: 'Low memory use' },
  'waits': { pt: 'Muita espera por banco ou rede', en: 'A lot of waiting on a database or the network' },
  'measured': { pt: 'Medi minha app (opcional)', en: 'I measured my app (optional)' },
  'liveMb': { pt: 'Heap vivo depois de um GC completo (MiB)', en: 'Live heap after a full GC (MiB)' },
  'offHeapMb': { pt: 'Pico de memória fora do heap (MiB)', en: 'Peak memory outside the heap (MiB)' },
  'help.live': {
    pt: 'Na JVM: `jcmd <pid> GC.run` e depois `jcmd <pid> GC.heap_info`. Some o "used" de cada geração (no Serial e no Parallel, a nova aparece com 0K) e divida por 1024 se estiver em K. O GC.run pausa a app: faça num teste de carga, não em horário de pico.',
    en: 'On the JVM: `jcmd <pid> GC.run`, then `jcmd <pid> GC.heap_info`. Add up the "used" of each generation (on Serial and Parallel, the young one shows 0K) and divide by 1024 if it is in K. GC.run pauses the app: do it in a load test, not at peak time.',
  },
  'help.live.native': {
    pt: 'Na native, deixe vazio se não tiver a medição: os comandos jcmd são da JVM.',
    en: 'On native, leave it empty if you do not have the measurement: the jcmd commands are for the JVM.',
  },
  'help.offHeap': {
    pt: 'Suba a app com `-XX:NativeMemoryTracking=summary` e, sob carga, rode `jcmd <pid> VM.native_memory summary scale=MB`: "committed" do Total menos o do Java Heap.',
    en: 'Start the app with `-XX:NativeMemoryTracking=summary` and, under load, run `jcmd <pid> VM.native_memory summary scale=MB`: "committed" of Total minus the one of Java Heap.',
  },
  'help.offHeap.native': {
    pt: 'No Linux, use o pico do processo inteiro (VmHWM em /proc/<pid>/status). Ele vem em kB (divida por 1024) e já inclui o heap: a conta fica segura, mas pode pedir bem mais memória que o necessário.',
    en: 'On Linux, use the peak of the whole process (VmHWM in /proc/<pid>/status). It is in kB (divide by 1024) and already includes the heap: the result is safe, but may ask for much more memory than needed.',
  },

  'error.cpu.number': { pt: 'Digite um número, como 2 ou 0,5.', en: 'Type a number, like 2 or 0.5.' },
  'error.number': { pt: 'Digite um número inteiro, só com dígitos.', en: 'Type a whole number, digits only.' },
  'error.range': { pt: 'Use um valor de {min} a {max}.', en: 'Use a value from {min} to {max}.' },
  'error.step': { pt: 'Use múltiplos de 0,25.', en: 'Use multiples of 0.25.' },

  'result': { pt: 'Resultado', en: 'Result' },
  'heap': { pt: 'Heap', en: 'Heap' },
  'reserve': { pt: 'Reserva', en: 'Reserve' },
  'limit': { pt: 'Limite', en: 'Limit' },
  'refusal.no-heap': {
    pt: 'A memória não basta: sobram menos de 64 MiB para o heap. Mínimo para esta entrada: {mb} MiB.',
    en: 'Not enough memory: less than 64 MiB is left for the heap. Minimum for this input: {mb} MiB.',
  },
  'refusal.no-heap.over': {
    pt: 'A memória não basta: sobram menos de 64 MiB para o heap. Mínimo para esta entrada: {mb} MiB, acima do máximo desta página (65536).',
    en: "Not enough memory: less than 64 MiB is left for the heap. Minimum for this input: {mb} MiB, above this page's maximum (65536).",
  },
  'refusal.live-too-big': {
    pt: 'O heap vivo medido não cabe nesta memória. Mínimo para esta entrada: {mb} MiB.',
    en: 'The measured live heap does not fit in this memory. Minimum for this input: {mb} MiB.',
  },
  'refusal.live-too-big.over': {
    pt: 'O heap vivo medido não cabe nesta memória. Mínimo para esta entrada: {mb} MiB, acima do máximo desta página (65536).',
    en: "The measured live heap does not fit in this memory. Minimum for this input: {mb} MiB, above this page's maximum (65536).",
  },

  'warnings': { pt: 'Avisos', en: 'Warnings' },
  'warning.memory-short': {
    pt: 'Para a folga recomendada seriam {mb} MiB. Com menos, o GC trabalha mais vezes.',
    en: 'The recommended headroom needs {mb} MiB. With less, the GC runs more often.',
  },
  'warning.live-tight': {
    pt: 'O heap está muito perto do que a app mantém vivo. O GC pode rodar quase o tempo todo.',
    en: 'The heap is very close to what the app keeps alive. The GC may run almost all the time.',
  },
  'warning.reserve-floor': {
    pt: 'A medição fora do heap parece baixa demais. Usamos {mb} MiB de reserva: confira a medição.',
    en: 'The off-heap measurement looks too low. We used a reserve of {mb} MiB: check the measurement.',
  },
  'warning.one-cpu': {
    pt: 'Com 1 CPU, a app, o GC e o JIT disputam o mesmo núcleo.',
    en: 'With 1 CPU, the app, the GC and the JIT compete for the same core.',
  },
  'warning.one-cpu.native': {
    pt: 'Com 1 CPU, a app e o GC disputam o mesmo núcleo.',
    en: 'With 1 CPU, the app and the GC compete for the same core.',
  },
  'warning.one-cpu-latency': {
    pt: 'Com 1 CPU usamos o Serial, que para a app durante toda a coleta. Para latência baixa, dê 2 CPUs ou mais.',
    en: 'With 1 CPU we use Serial, which stops the app for the whole collection. For low latency, give it 2 or more CPUs.',
  },
  'warning.one-cpu-latency.native': {
    pt: 'Com 1 CPU, a app e o GC disputam o mesmo núcleo. O Serial, padrão da native image, para a app durante toda a coleta.',
    en: 'With 1 CPU, the app and the GC compete for the same core. Serial, the native image default, stops the app for the whole collection.',
  },
  'warning.cpu-throttled': {
    pt: 'Abaixo de 1 CPU, a JVM conta 1, mas o limite freia o processo. A partida é a que mais sofre.',
    en: 'Below 1 CPU the JVM counts 1, but the limit throttles the process. Startup suffers the most.',
  },
  'warning.cpu-throttled.native': {
    pt: 'Abaixo de 1 CPU, o limite freia o processo.',
    en: 'Below 1 CPU, the limit throttles the process.',
  },
  'warning.serial-big-heap': {
    pt: 'O Serial coleta com uma thread só: com heap acima de 4 GiB, as pausas podem ser longas.',
    en: 'Serial collects with a single thread: with a heap above 4 GiB, pauses can be long.',
  },
  'warning.zgc-memory': {
    pt: 'O ZGC costuma usar mais memória que os outros. Se você mediu com outro coletor, meça de novo com ele.',
    en: 'ZGC usually needs more memory than the others. If you measured with another collector, measure again with it.',
  },
  'warning.collector-set': {
    pt: 'Se a imagem já escolhe outro coletor, a JVM não inicia ("Multiple garbage collectors selected"). Confira as opções da imagem.',
    en: 'If the image already picks another collector, the JVM does not start ("Multiple garbage collectors selected"). Check the image\'s options.',
  },
  'warning.image-heap': {
    pt: 'Se o comando da imagem ou `JDK_JAVA_OPTIONS` já define `-Xmx`, ele vence o daqui e o limite deixa de servir: tire-o de lá.',
    en: "If the image's command or `JDK_JAVA_OPTIONS` already sets `-Xmx`, it beats the one here and the limit no longer fits: remove it there.",
  },
  'warning.no-measurements': {
    pt: 'Sem as duas medições, parte da memória saiu de uma regra geral. Meça a app e refaça a conta.',
    en: 'Without both measurements, part of the memory comes from a rule of thumb. Measure the app and redo the numbers.',
  },
  'warning.waits': {
    pt: 'Com muita espera, threads virtuais podem ajudar: `spring.threads.virtual.enabled=true` no Spring Boot, `@RunOnVirtualThread` no Quarkus.',
    en: 'With a lot of waiting, virtual threads can help: `spring.threads.virtual.enabled=true` in Spring Boot, `@RunOnVirtualThread` in Quarkus.',
  },

  'targets': { pt: 'Onde a app roda', en: 'Where the app runs' },
  'target.kubernetes': { pt: 'Kubernetes', en: 'Kubernetes' },
  'target.helm': { pt: 'Helm', en: 'Helm' },
  'target.systemd': { pt: 'Servidor (systemd)', en: 'Server (systemd)' },
  'placeholder.kubernetes': { pt: 'Troque {app} e a imagem pelos seus.', en: 'Replace {app} and the image with your own.' },
  'placeholder.systemd': {
    pt: 'Troque {app}, o usuário e os caminhos pelos seus.',
    en: 'Replace {app}, the user and the paths with your own.',
  },
  'native-args': {
    pt: '`args` substitui o CMD da imagem. Se a imagem inicia a app pelo CMD, sem ENTRYPOINT, ponha o comando antes das opções.',
    en: "`args` replaces the image's CMD. If the image starts the app through CMD, with no ENTRYPOINT, put the command before the options.",
  },
  'helm.values': {
    pt: 'Substitua o `resources` que já existe no seu values.yaml; não deixe dois.',
    en: 'Replace the `resources` already in your values.yaml; do not leave two.',
  },
  'helm.template': {
    pt: 'O modelo do `helm create` não usa este campo. Inclua estas linhas no container; se o seu modelo já tem `{field}`, junte os dois:',
    en: 'The `helm create` template does not use this field. Add these lines to the container; if your template already has `{field}`, merge the two:',
  },
  'copy': { pt: 'Copiar', en: 'Copy' },
  'copied': { pt: 'Copiado!', en: 'Copied!' },

  'link.visualizer': { pt: 'Abrir o visualizador', en: 'Open the visualizer' },
  'link.simulate': { pt: 'Ver na simulação', en: 'See in the simulation' },
  'link.simulate.note': {
    pt: 'A simulação usa {ram} GB e heap de 25% da memória; os números dela são ilustrativos.',
    en: 'The simulation uses {ram} GB and a heap of 25% of the memory; its numbers are illustrative.',
  },
  'link.simulate.approx': { pt: 'Aproximação: ', en: 'Approximation: ' },
  'link.copy': { pt: 'Copiar link', en: 'Copy link' },
  'link.copy.note': {
    pt: 'Leva recursos e preferências. Suas medições ficam de fora.',
    en: 'Carries resources and preferences. Your measurements stay out.',
  },
  'link.field': { pt: 'Link desta configuração', en: 'Link to this configuration' },

  'why': { pt: 'Por que estes valores', en: 'Why these values' },
  'why.collector': { pt: 'Coletor', en: 'Collector' },
  'why.oom': { pt: 'Falta de memória', en: 'Out of memory' },
  'why.cpus': { pt: 'CPUs que a JVM vê', en: 'CPUs the JVM sees' },
  'origin.jvm': { pt: 'regra da JVM', en: 'JVM rule' },
  'origin.measured': { pt: 'medição sua', en: 'your measurement' },
  'origin.guide': { pt: 'guia oficial', en: 'official guide' },
  'origin.ours': { pt: 'recomendação nossa', en: 'our recommendation' },
  'source.collectors': { pt: 'Guia de coletores da Oracle', en: "Oracle's collector guide" },
  'source.native': { pt: 'Guia da native image', en: 'Native image guide' },
  'source.cpus': { pt: 'Código do JDK 25', en: 'JDK 25 source code' },

  'reason.heap': { pt: 'O que sobra da memória depois da reserva.', en: 'What is left of the memory after the reserve.' },
  'reason.heap.measured': {
    pt: '{factor} vezes o heap vivo, para o GC ter folga, até o que cabe na memória (mínimo de 64 MiB).',
    en: '{factor} times the live heap, so the GC has headroom, up to what fits in memory (minimum of 64 MiB).',
  },
  'reason.reserve': {
    pt: 'Espaço para metaspace, código compilado, pilhas e buffers.',
    en: 'Room for metaspace, compiled code, stacks and buffers.',
  },
  'reason.reserve.native': {
    pt: 'Espaço para o próprio executável, pilhas e buffers.',
    en: 'Room for the executable itself, stacks and buffers.',
  },
  'reason.reserve.measured': { pt: 'O pico que você mediu mais 20%.', en: 'The peak you measured plus 20%.' },
  'reason.limit': {
    pt: 'Heap mais reserva, arredondado para cima. Acima disso, o sistema encerra o processo (no Kubernetes, OOMKilled).',
    en: 'Heap plus reserve, rounded up. Above it, the system kills the process (on Kubernetes, OOMKilled).',
  },
  'reason.cpus': {
    pt: 'A JVM arredonda a cota de CPU para cima, no mínimo 1, e dimensiona GC e JIT por ela.',
    en: 'The JVM rounds the CPU quota up, to at least 1, and sizes GC and JIT from it.',
  },
  'reason.processors': {
    pt: 'Sem limite, a JVM contaria todos os núcleos da máquina: no Kubernetes ela ignora o requests.cpu.',
    en: 'With no limit, the JVM would count every core of the machine: on Kubernetes it ignores requests.cpu.',
  },
  'reason.oom': {
    pt: 'Encerra a JVM no primeiro OutOfMemoryError, para que o Kubernetes ou o systemd a reinicie.',
    en: 'Ends the JVM at the first OutOfMemoryError, so that Kubernetes or systemd restarts it.',
  },
  'reason.oom.native': {
    pt: 'Encerra o processo no primeiro OutOfMemoryError, para que o Kubernetes ou o systemd o reinicie. Conferido no GraalVM 25; em outra versão, teste antes.',
    en: 'Ends the process at the first OutOfMemoryError, so that Kubernetes or systemd restarts it. Checked on GraalVM 25; test it first on another version.',
  },
  'collector.native': { pt: 'O padrão da native image é o Serial GC.', en: 'Native image uses Serial GC by default.' },
  'collector.one-cpu': { pt: 'Com um processador só, o guia indica o Serial.', en: 'On a single processor, the guide points to Serial.' },
  'collector.latency-one-cpu': {
    pt: 'Com um processador só, preferimos o Serial: os coletores concorrentes disputariam o núcleo com a app.',
    en: 'On a single processor we prefer Serial: the concurrent collectors would compete with the app for the core.',
  },
  'collector.footprint': {
    pt: 'O Serial é o que menos gasta com estruturas próprias e threads.',
    en: 'Serial spends the least on its own structures and threads.',
  },
  'collector.throughput': {
    pt: 'Para desempenho máximo, aceitando pausas longas, o guia indica o Parallel.',
    en: 'For peak performance, accepting long pauses, the guide points to Parallel.',
  },
  'collector.latency-zgc': {
    pt: 'Quando o tempo de resposta é prioridade alta, o guia indica o ZGC.',
    en: 'When response time is a high priority, the guide points to ZGC.',
  },
  'collector.latency-g1': {
    pt: 'Com heap menor que 2 GiB preferimos o G1: o ZGC precisa de folga para coletar enquanto a app roda.',
    en: 'With a heap under 2 GiB we prefer G1: ZGC needs headroom to collect while the app runs.',
  },
  'collector.balanced': {
    pt: 'O G1 busca pausas curtas sem abrir mão de muita vazão.',
    en: 'G1 aims for short pauses without giving up much throughput.',
  },
} satisfies Record<string, Localized>;

export type ConfigKey = keyof typeof CONFIG_STRINGS;

/** The text of a key, with each {name} replaced by its value. */
export function ct(key: ConfigKey, lang: Lang, values: Record<string, string | number> = {}): string {
  return CONFIG_STRINGS[key][lang].replace(/\{(\w+)\}/g, (hole, name: string) => String(values[name] ?? hole));
}
