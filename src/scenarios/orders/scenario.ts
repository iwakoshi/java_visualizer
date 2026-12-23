import { AOT_REJECTED_WARNING } from '../../engine/constants';
import type {
  ApRound, EventKind, GeneratedArtifact, HotMethod, MethodBytecode, Scenario, SourceFile,
} from '../../engine/types';
import type { Localized } from '../../i18n/types';
import sourcesJson from './generated/sources.json';
import bytecodeJson from './generated/bytecode.json';
import apRoundsJson from './generated/ap-rounds.json';
import augmentationJson from './generated/augmentation.json';
import giftItemJson from './generated/gift-item.json';

const sources: SourceFile[] = sourcesJson;
const bytecode: MethodBytecode[] = bytecodeJson;
const apRounds: ApRound[] = apRoundsJson;
const augmentation = augmentationJson as GeneratedArtifact[];
const giftItem: { sources: SourceFile[]; bytecode: MethodBytecode[] } = giftItemJson;

const PKG = 'com.example.orders.';
const appClasses = [
  ...sources.map((s) => s.path.replace(/\.java$/, '').replaceAll('/', '.')),
  ...apRounds.flatMap((r) => r.generated.map((g) => g.path.replace(/\.java$/, '').replaceAll('/', '.'))),
].filter((n, i, all) => n.startsWith(PKG) && all.indexOf(n) === i);

const classes: Scenario['classes'] = [
  { name: 'java.lang.Object', loader: 'bootstrap' },
  { name: 'java.lang.String', loader: 'bootstrap' },
  { name: 'java.util.ArrayList', loader: 'bootstrap' },
  { name: 'java.sql.Timestamp', loader: 'platform' },
  { name: 'java.net.http.HttpClient', loader: 'platform' },
  ...appClasses.map((name) => ({ name, loader: 'app' as const })),
];

const hotMethods: HotMethod[] = [
  {
    id: 'PriceCalculator.total', className: 'PriceCalculator', method: 'total',
    callsPerRequest: 1, inlines: ['Item.price'], escapeAnalysis: true,
    c2: {
      bytes: 48,
      calls: ['Order.items', 'ArrayList.iterator', 'Itr.hasNext', 'Itr.next'],
      virtualCall: 'Item.price',
      receivers: [
        { className: 'Item', fromMs: 0 },
        { className: 'DiscountedItem', fromMs: 40000 },
        { className: 'GiftItem', fromMs: 80000 },
      ],
      object: { name: 'ArrayList$Itr', bytes: 32 },
    },
    stack: ['OrderService.process'],
  },
  { id: 'Item.price', className: 'Item', method: 'price', callsPerRequest: 5, stack: ['OrderService.process', 'PriceCalculator.total'] },
  { id: 'OrderService.process', className: 'OrderService', method: 'process', callsPerRequest: 1 },
];

const JVMS5 = 'https://docs.oracle.com/javase/specs/jvms/se25/html/jvms-5.html';
const JAVAC = 'https://docs.oracle.com/en/java/javase/25/docs/specs/man/javac.html';
const API = 'https://docs.oracle.com/en/java/javase/25/docs/api/';
const JAVA_CMD = 'https://docs.oracle.com/en/java/javase/25/docs/specs/man/java.html';
const HOTSPOT_PERF = 'https://docs.oracle.com/en/java/javase/25/vm/java-hotspot-virtual-machine-performance-enhancements.html';
const NATIVE = 'https://www.graalvm.org/latest/reference-manual/native-image/';
const GC_TUNING = 'https://docs.oracle.com/en/java/javase/25/gctuning/';

const c = (pt: string, en: string): Localized => ({ pt, en });

const captions: Record<EventKind, Localized> = {
  'javac.parse': c(
    'O javac lê os .java e monta a árvore sintática (AST) de cada classe.',
    'javac reads the .java files and builds the syntax tree (AST) of each class.'),
  'ap.round': c(
    'Cada rodada de annotation processing pode gerar novas fontes; o javac repete até uma rodada não gerar nada.',
    'Each annotation-processing round may generate new sources; javac repeats until a round generates nothing.'),
  'javac.emit': c(
    'O javac traduz a AST para bytecode e grava os .class, incluindo os gerados pelos processadores.',
    'javac lowers the AST to bytecode and writes the .class files, including those from the processors.'),
  'augment.generate': c(
    'No build, o Quarkus analisa a app e gera o código de DI e de configuração que outros frameworks descobririam só em runtime.',
    'At build time Quarkus analyzes the app and generates the DI and config code that other frameworks discover only at runtime.'),
  'native.analysis': c(
    'O native-image faz análise de alcançabilidade a partir do main e descobre todo o código que pode executar.',
    'native-image runs a reachability analysis from main and finds all the code that can execute.'),
  'native.compile': c(
    'O código alcançável é compilado antecipadamente (AOT) em um executável nativo, sem JVM nem JIT.',
    'The reachable code is ahead-of-time (AOT) compiled into a native executable, with no JVM and no JIT.'),
  'jvm.boot': c(
    'A JVM inicializa o runtime e carrega as classes essenciais do bootstrap antes de chamar o main.',
    'The JVM initializes its runtime and loads the essential bootstrap classes before calling main.'),
  'native.boot': c(
    'O executável nativo inicia direto em código de máquina: o heap da imagem já traz os objetos criados no build, sem JVM para iniciar, sem carregar nem verificar classes e sem JIT.',
    'The native executable starts straight in machine code: the image heap already holds the objects created at build time, with no JVM to start, no class loading or verification and no JIT.'),
  'cl.load': c(
    'O class loader localiza o .class, valida o bytecode e prepara a classe (carregar e ligar). A inicialização espera o primeiro uso ativo.',
    'The class loader finds the .class, verifies the bytecode and prepares the class (load and link). Initialization waits for the first active use.'),
  'cl.scan': c(
    'O framework tradicional varre o classpath em runtime procurando classes anotadas; isso custa tempo a cada start.',
    'The traditional framework scans the classpath at runtime looking for annotated classes; this costs time on every start.'),
  'reflection': c(
    'O framework tradicional usa reflection em runtime para inspecionar classes e invocar construtores e métodos.',
    'The traditional framework uses runtime reflection to inspect classes and invoke constructors and methods.'),
  'di.wire': c(
    'Os beans são instanciados e ligados uns aos outros: injeção de dependências, em runtime ou já resolvida no build.',
    'Beans are instantiated and wired together: dependency injection, resolved at runtime or already at build time.'),
  'ready': c(
    'A aplicação está pronta para atender requisições; o tempo até aqui é o tempo de startup.',
    'The application is ready to serve requests; the time up to here is the startup time.'),
  'jit.enqueue': c(
    'Um método esquentou: o contador de invocações passou do limite e ele entra na fila de compilação do JIT.',
    'A method got hot: its invocation counter crossed the threshold and it enters the JIT compile queue.'),
  'jit.compiled': c(
    'O compilador JIT (C1 ou C2) gera código de máquina para o método, que passa a rodar bem mais rápido que interpretado.',
    'The JIT compiler (C1 or C2) emits machine code for the method, which now runs much faster than interpreted.'),
  'jit.inline': c(
    'O C2 embute (inline) o método chamado no chamador, o que abre caminho para outras otimizações como escape analysis.',
    'C2 inlines the callee into the caller, which opens the way for further optimizations such as escape analysis.'),
  'aot.train': c(
    'Execução de treino: a app roda uma vez com -XX:AOTCacheOutput e o JDK grava as classes carregadas e os perfis de execução.',
    'Training run: the app runs once with -XX:AOTCacheOutput and the JDK records the loaded classes and the execution profiles.'),
  'aot.create': c(
    'O JDK cria o arquivo de AOT cache (app.aot) com as classes já carregadas e ligadas e com os perfis do treino.',
    'The JDK creates the AOT cache file (app.aot) with the already loaded and linked classes and the training profiles.'),
  'aot.rejected': c(
    `A JVM avisa "${AOT_REJECTED_WARNING}" e segue sem o cache: o coletor de lixo da execução é incompatível com o do treino (no JDK 25, um cache treinado com G1 não vale com ZGC, e vice-versa).`,
    `The JVM warns "${AOT_REJECTED_WARNING}" and carries on without the cache: the run's garbage collector is incompatible with the one used in training (in JDK 25 a cache trained with G1 is not usable under ZGC, and the other way round).`),
  'gc.young': c(
    'Coleta jovem: o eden encheu; a app para, os objetos vivos vão para o survivor e os mais velhos são promovidos ao old. A duração mostrada é ilustrativa.',
    'Young collection: eden filled up; the app stops, live objects are copied to a survivor space and the older ones are promoted to old. The pause length shown is illustrative.'),
  'gc.full': c(
    'Coleta cheia: o old não tem mais espaço; a app para enquanto o heap inteiro é marcado e compactado. É a pausa mais longa e a que mais se evita. Valores ilustrativos.',
    'Full collection: old has no room left; the app stops while the whole heap is marked and compacted. It is the longest pause and the one tuning tries to avoid. Illustrative numbers.'),
  'gc.mixed': c(
    'Coleta mista do G1: uma coleta jovem que também esvazia as regiões do old com mais lixo, escolhidas depois da marcação concorrente. Pausa ilustrativa.',
    'G1 mixed collection: a young collection that also evacuates the old regions with the most garbage, picked after the concurrent mark. Illustrative pause.'),
  'gc.concurrent': c(
    'Trabalho concorrente do GC, com a app rodando: no G1 é o ciclo de marcação do old (mark); no ZGC, os ciclos jovem (young) e velho (old), com pausas curtas só nas bordas. Os threads de GC tomam núcleos da app. Os valores de pausa são ilustrativos.',
    'Concurrent GC work while the app keeps running: in G1 it is the old-generation mark cycle (mark); in ZGC the young and old cycles (young, old), with only short pauses at the edges. GC threads take cores from the app. Pause numbers are illustrative.'),
  'gc.stall': c(
    'Parada por alocação (allocation stall): a app espera o ZGC alcançar, não é uma pausa de GC. Os ciclos chegaram mais rápido do que os threads concorrentes conseguem terminá-los; até o atraso voltar ao limite, as threads que alocam ficam paradas (no log do JDK: "Allocation Stall"). Valores ilustrativos.',
    'Allocation stall: the app waits for ZGC to catch up, it is not a GC pause. Cycles arrived faster than the concurrent threads can finish them; until the backlog is back within its bound, the allocating threads wait (JDK log: "Allocation Stall"). Illustrative numbers.'),
  'jit.deopt': c(
    'Uma suposição do JIT deixou de valer, por exemplo uma nova subclasse tornou a chamada polimórfica; o método volta ao interpretador.',
    'A JIT assumption no longer holds, for example a new subclass made the call polymorphic; the method falls back to the interpreter.'),
};

/** Class loading from the AOT cache is a different story from the generic cl.load caption; each deopt reason has its own too. */
const sourceCaptions: Scenario['sourceCaptions'] = {
  'aot-cache': {
    'cl.load': c(
      'A classe chega já carregada e ligada do AOT cache: sem ler o .class, sem parsear e sem verificar o bytecode em runtime. A inicialização continua esperando o primeiro uso ativo.',
      'The class arrives already loaded and linked from the AOT cache: no .class reading, parsing or bytecode verification at runtime. Initialization still waits for the first active use.'),
  },
  'aot-cache-zgc': {
    'cl.load': c(
      'A classe vem do AOT cache, mas com ZGC no JDK 25 os objetos arquivados do cache não são usados: só as classes. Carregar objetos do cache com qualquer coletor chega com o JEP 516 (JDK 26).',
      'The class comes from the AOT cache, but under ZGC in JDK 25 the cache\'s archived objects are not used: only the classes. Loading cached objects with any collector arrives with JEP 516 (JDK 26).'),
  },
  'class_check': {
    'jit.deopt': c(
      'O C2 tinha apostado que todos os itens eram do tipo Item. Chegou um DiscountedItem, a aposta caiu e o método volta ao interpretador até ser recompilado. É o funcionamento normal do C2.',
      'C2 had bet that every item was an Item. A DiscountedItem arrived, the bet failed, and the method falls back to the interpreter until it is recompiled. This is how C2 normally works.'),
  },
  'bimorphic_or_optimized_type_check': {
    'jit.deopt': c(
      'O código do C2 tratava dois tipos de item. Chegou um terceiro, e o método volta ao interpretador. Na próxima compilação, o C2 deixa price() como chamada virtual.',
      'The C2 code handled two item types. A third one arrived, and the method falls back to the interpreter. In the next compilation C2 leaves price() as a virtual call.'),
  },
};

const refs: Record<EventKind, string> = {
  'javac.parse': JAVAC,
  'ap.round': `${API}java.compiler/javax/annotation/processing/Processor.html`,
  'javac.emit': JAVAC,
  'augment.generate': 'https://quarkus.io/guides/writing-extensions',
  'native.analysis': NATIVE,
  'native.compile': NATIVE,
  'jvm.boot': JVMS5,
  'native.boot': `${NATIVE}basics/`,
  'cl.load': JVMS5,
  'cl.scan': `${API}java.base/java/lang/ClassLoader.html`,
  'reflection': `${API}java.base/java/lang/reflect/package-summary.html`,
  'di.wire': 'https://quarkus.io/guides/cdi-reference',
  'ready': 'https://quarkus.io/guides/performance-measure',
  'jit.enqueue': JAVA_CMD,
  'jit.compiled': JAVA_CMD,
  'jit.inline': HOTSPOT_PERF,
  'jit.deopt': JAVA_CMD,
  'aot.train': 'https://openjdk.org/jeps/514',
  'aot.create': 'https://openjdk.org/jeps/483',
  'aot.rejected': JAVA_CMD,
  'gc.young': GC_TUNING,
  'gc.full': GC_TUNING,
  'gc.mixed': GC_TUNING,
  'gc.concurrent': 'https://openjdk.org/jeps/439',
  'gc.stall': 'https://docs.oracle.com/en/java/javase/25/gctuning/z-garbage-collector.html',
};

/** The traditional lane is framework-neutral: its sources must not be Quarkus guides. */
const laneRefs: Scenario['laneRefs'] = {
  traditional: {
    'di.wire': 'https://jakarta.ee/specifications/dependency-injection/2.0/',
    'ready': 'https://kubernetes.io/docs/concepts/workloads/pods/probes/',
  },
  'traditional-aot': {
    'di.wire': 'https://jakarta.ee/specifications/dependency-injection/2.0/',
    'ready': 'https://kubernetes.io/docs/concepts/workloads/pods/probes/',
    'cl.load': 'https://openjdk.org/jeps/483',
    'jit.compiled': 'https://openjdk.org/jeps/515',
  },
};

export const orders: Scenario = {
  id: 'orders',
  title: c('Pedidos (orders)', 'Orders'),
  sources,
  bytecode,
  apRounds,
  augmentation,
  classes,
  hotMethods,
  anonymousHotMethods: 60,
  captions,
  sourceCaptions,
  refs,
  laneRefs,
};

/** The app whose orders also carry a `GiftItem` (3 item types). Everything else is shared with `orders`. */
export const ordersWithGift: Scenario = {
  ...orders,
  sources: [...sources, ...giftItem.sources],
  bytecode: [...bytecode, ...giftItem.bytecode],
  classes: [...classes, { name: `${PKG}GiftItem`, loader: 'app' }],
};
