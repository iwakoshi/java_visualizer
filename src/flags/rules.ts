import type { AppThreads, Collector, LaneId, Params } from '../engine/types';
import { APP_POOL_THREADS } from '../engine/constants';
import { heapLayout } from '../engine/heap';
import type { Localized } from '../i18n/types';

export type FlagSource = 'default' | 'derived' | 'explicit';
export interface FlagValue {
  flag: string;
  value: string;
  source: FlagSource;
  area: 'cpu' | 'jit' | 'gc' | 'aot';
  rule: Localized;
}

type TieredOpts = Pick<Params, 'tieredCompilation' | 'tieredStopAtLevel'>;

/** Model of JDK 25 os::active_processor_count(): container quota/period wins; CPU shares are ignored (JDK 19+). */
export function activeProcessorCount(p: Pick<Params, 'cores' | 'containerCpuLimit'>): number {
  if (p.containerCpuLimit === null) return p.cores;
  return Math.min(p.cores, Math.max(1, Math.ceil(p.containerCpuLimit)));
}

const log2i = (n: number): number => Math.floor(Math.log2(n));

/** Fewest compiler threads (min_count in compilationPolicy.cpp): one per compiler that exists in this mode. */
const minCompilers = (p: TieredOpts): number => (p.tieredCompilation && p.tieredStopAtLevel === 4 ? 2 : 1);

/** CICompilerCount as in CompilationPolicy::initialize() (compilationPolicy.cpp), split between C1 and C2 threads. */
export function ciCompilerCount(
  activeCpus: number,
  opts: TieredOpts = { tieredCompilation: true, tieredStopAtLevel: 4 },
): { total: number; c1: number; c2: number } {
  const log = log2i(Math.max(activeCpus, 1));
  const loglog = log2i(Math.max(log, 1));
  const total = Math.max(Math.floor((log * loglog * 3) / 2), minCompilers(opts));
  if (!opts.tieredCompilation) return { total, c1: 0, c2: total };
  if (opts.tieredStopAtLevel === 1) return { total, c1: total, c2: 0 };
  const c1 = Math.max(Math.floor(total / 3), 1);
  const c2 = Math.max(total - c1, 1);
  return { total, c1, c2 };
}

/** workerPolicy.cpp: 1:1 up to 8 CPUs, then 5/8 of the extra CPUs. */
export function parallelGcThreads(n: number): number {
  return n <= 8 ? n : 8 + Math.floor(((n - 8) * 5) / 8);
}

export type CollectorWhy = 'explicit' | 'server' | 'few-cpus' | 'little-ram' | 'native';

/** Which collector the lane runs: native is always Serial; `default` is the JVM ergonomics (server-class machine → G1). */
export function resolveCollector(lane: LaneId, p: Params): { collector: Collector; why: CollectorWhy } {
  if (lane === 'native') return { collector: 'serial', why: 'native' };
  if (p.gc !== 'default') return { collector: p.gc, why: 'explicit' };
  if (activeProcessorCount(p) < 2) return { collector: 'serial', why: 'few-cpus' };
  if (p.ramGb * 1024 < 1792) return { collector: 'serial', why: 'little-ram' };
  return { collector: 'g1', why: 'server' };
}

/** GC worker threads (stop-the-world and concurrent) of a collector on `activeCpus` CPUs. */
export function gcThreadCounts(collector: Collector, activeCpus: number): { parallel: number; concurrent: number } {
  const n = Math.max(1, activeCpus);
  switch (collector) {
    case 'serial': return { parallel: 0, concurrent: 0 };
    case 'parallel': return { parallel: parallelGcThreads(n), concurrent: 0 };
    case 'g1': {
      const parallel = parallelGcThreads(n);
      return { parallel, concurrent: Math.max(1, Math.floor((parallel + 2) / 4)) };
    }
    case 'zgc': return { parallel: Math.ceil(0.6 * n), concurrent: Math.ceil(0.25 * n) };
  }
}

function ciRule(n: number, ci: { total: number; c1: number; c2: number }, p: TieredOpts): Localized {
  const head = (l: 'pt' | 'en') =>
    `${l === 'pt' ? 'Com' : 'With'} ${n} CPU(s): total = ${l === 'pt' ? 'máx' : 'max'}(⌊⌊log₂(n)⌋ · ⌊log₂(log₂(n))⌋ · 3/2⌋, ${minCompilers(p)}) = ${ci.total}`;
  if (!p.tieredCompilation) {
    return {
      pt: `${head('pt')}; sem TieredCompilation só existe o C2 (sem C1): ${ci.c2} thread(s) C2.`,
      en: `${head('en')}; with TieredCompilation off only C2 exists (no C1): ${ci.c2} C2 thread(s).`,
    };
  }
  if (p.tieredStopAtLevel === 1) {
    return {
      pt: `${head('pt')}; com TieredStopAtLevel=1 todas as threads de compilação são C1: ${ci.c1}.`,
      en: `${head('en')}; with TieredStopAtLevel=1 all compiler threads are C1: ${ci.c1}.`,
    };
  }
  return {
    pt: `${head('pt')}; cerca de 1/3 para C1 (${ci.c1}) e o resto para C2 (${ci.c2}).`,
    en: `${head('en')}; about 1/3 go to C1 (${ci.c1}) and the rest to C2 (${ci.c2}).`,
  };
}

const COLLECTOR_FLAG: Record<Collector, string> = { serial: 'UseSerialGC', parallel: 'UseParallelGC', g1: 'UseG1GC', zgc: 'UseZGC' };

function collectorRule(c: Collector, why: CollectorWhy, n: number, ramGb: number): Localized {
  if (why === 'explicit') {
    const zgc = c === 'zgc';
    return {
      pt: `Escolhido explicitamente na linha de comando (${COLLECTOR_FLAG[c]}).${zgc ? ' Desde o JDK 24 (JEP 490) o ZGC é sempre geracional: o modo não geracional foi removido.' : ''}`,
      en: `Chosen explicitly on the command line (${COLLECTOR_FLAG[c]}).${zgc ? ' Since JDK 24 (JEP 490) ZGC is always generational: the non-generational mode was removed.' : ''}`,
    };
  }
  if (why === 'server') {
    return {
      pt: `Sem escolha explícita, a JVM escolheu o G1: a máquina é "server-class" (${n} CPUs ≥ 2 e ${ramGb * 1024} MB ≥ 1792 MB). Abaixo disso ela escolheria o SerialGC.`,
      en: `With no explicit choice the JVM picked G1: the machine is server-class (${n} CPUs ≥ 2 and ${ramGb * 1024} MB ≥ 1792 MB). Below that it would pick Serial.`,
    };
  }
  if (why === 'few-cpus') {
    return {
      pt: `Sem escolha explícita e com ${n} CPU (< 2), a JVM escolheu o SerialGC; o G1 exige ≥ 2 CPUs e ≥ 1792 MB.`,
      en: `With no explicit choice and ${n} CPU (< 2), the JVM picked Serial; G1 needs ≥ 2 CPUs and ≥ 1792 MB.`,
    };
  }
  return {
    pt: `Sem escolha explícita e com ${ramGb * 1024} MB (< 1792 MB), a JVM escolheu o SerialGC; o G1 exige ≥ 2 CPUs e ≥ 1792 MB.`,
    en: `With no explicit choice and ${ramGb * 1024} MB (< 1792 MB), the JVM picked Serial; G1 needs ≥ 2 CPUs and ≥ 1792 MB.`,
  };
}

function g1Flags(regionMb: number): FlagValue[] {
  return [
    {
      flag: 'G1HeapRegionSize', value: `${regionMb}m`, source: 'derived', area: 'gc',
      rule: {
        pt: 'O G1 divide o heap em regiões: maior potência de 2 ≤ heap / 2048, no mínimo 1 MB (então 1 MB até um heap de 2 GB).',
        en: 'G1 splits the heap into regions: the largest power of 2 ≤ heap / 2048, at least 1 MB (so 1 MB up to a 2 GB heap).',
      },
    },
    {
      flag: 'MaxGCPauseMillis', value: '200', source: 'default', area: 'gc',
      rule: {
        pt: 'Meta de pausa do G1 (padrão 200 ms): ele dimensiona a geração jovem para tentar respeitá-la; não é garantia.',
        en: 'G1 pause-time goal (default 200 ms): it sizes the young generation to try to meet it; it is not a guarantee.',
      },
    },
  ];
}

/** Safepoint polls inside C2 counted loops: G1 and ZGC turn them on (loop strip mining), Serial and Parallel do not. */
function loopSafepointFlags(collector: Collector): FlagValue[] {
  const on = collector === 'g1' || collector === 'zgc';
  const rule: Localized = on
    ? {
        pt: 'Laços contados compilados pelo C2 checam o safepoint a cada 1000 iterações: um laço longo não segura a pausa.',
        en: 'Counted loops compiled by C2 poll for a safepoint every 1000 iterations: a long loop does not hold up the pause.',
      }
    : {
        pt: 'Laços contados compilados pelo C2 podem rodar sem checar o safepoint: um laço longo atrasa a chegada, e todas as outras threads esperam.',
        en: 'Counted loops compiled by C2 may run without polling for a safepoint: a long loop delays reaching it, and every other thread waits.',
      };
  const source: FlagSource = on ? 'derived' : 'default';
  return [
    { flag: 'UseCountedLoopSafepoints', value: String(on), source, area: 'jit', rule },
    { flag: 'LoopStripMiningIter', value: on ? '1000' : '0', source, area: 'jit', rule },
  ];
}

/** What runs the app's requests: the virtual thread scheduler, or the server's pool of platform threads. */
function appThreadFlags(threads: AppThreads, activeCpus: number): FlagValue[] {
  if (threads === 'platform') {
    return [{
      flag: 'server.tomcat.threads.max', value: String(APP_POOL_THREADS), source: 'default', area: 'cpu',
      rule: {
        pt: `Padrão do servidor, não da JVM: ${APP_POOL_THREADS} threads no Tomcat. No Quarkus o equivalente é quarkus.thread-pool.max-threads = máx(8 × CPUs, 200). A simulação usa ${APP_POOL_THREADS} em todas as pistas.`,
        en: `A server default, not a JVM one: ${APP_POOL_THREADS} threads in Tomcat. In Quarkus the equivalent is quarkus.thread-pool.max-threads = max(8 × CPUs, 200). The simulation uses ${APP_POOL_THREADS} in every lane.`,
      },
    }];
  }
  return [
    {
      flag: 'jdk.virtualThreadScheduler.parallelism', value: String(activeCpus), source: 'default', area: 'cpu',
      rule: {
        pt: 'Quantas carriers executam as threads virtuais: por padrão, uma por CPU ativa.',
        en: 'How many carriers run the virtual threads: by default, one per active CPU.',
      },
    },
    {
      flag: 'jdk.virtualThreadScheduler.maxPoolSize', value: String(Math.max(activeCpus, 256)), source: 'default', area: 'cpu',
      rule: {
        pt: 'Limite de carriers quando o escalonador precisa compensar uma que ficou bloqueada: máx(parallelism, 256).',
        en: 'Carrier limit when the scheduler has to make up for one that is blocked: max(parallelism, 256).',
      },
    },
  ];
}

export function computeFlags(p: Params): FlagValue[] {
  const n = activeProcessorCount(p);
  const ci = ciCompilerCount(n, p);
  const { collector, why } = resolveCollector('traditional', p);
  /** Only when the JVM chose the collector: an explicit choice holds whatever the CPUs and RAM. */
  const serialCaveat: Localized = why === 'explicit'
    ? { pt: '', en: '' }
    : {
        pt: ' Com < 2 CPUs ou < ~1792 MB o HotSpot escolhe SerialGC e isto não se aplica.',
        en: ' With < 2 CPUs or < ~1792 MB HotSpot picks SerialGC and this does not apply.',
      };
  const threads = gcThreadCounts(collector, n);
  const heap = heapLayout(p);
  const heapFlag = heap.heapMb >= 1024 ? `${heap.heapMb / 1024}g` : `${heap.heapMb}m`;

  const cpuRule: Localized = p.containerCpuLimit === null
    ? {
        pt: 'Quantidade de CPUs que a JVM enxerga: sem container, todos os núcleos da máquina. Pode ser forçada com -XX:ActiveProcessorCount.',
        en: 'The CPU count the JVM sees: without a container, every core of the machine. It can be forced with -XX:ActiveProcessorCount.',
      }
    : {
        pt: 'Quantidade de CPUs que a JVM enxerga: em container, cota/período de CPU (arredondado para cima, mínimo 1), limitado aos núcleos reais. CPU shares são ignoradas desde o JDK 19. Pode ser forçada com -XX:ActiveProcessorCount.',
        en: 'The CPU count the JVM sees: in a container, the CPU quota/period (rounded up, minimum 1), capped at the real cores. CPU shares are ignored since JDK 19. It can be forced with -XX:ActiveProcessorCount.',
      };

  const tieredExplicit = !p.tieredCompilation;
  const levelExplicit = p.tieredStopAtLevel !== 4;

  return [
    { flag: 'ActiveProcessorCount', value: String(n), source: p.containerCpuLimit === null ? 'default' : 'derived', area: 'cpu', rule: cpuRule },
    {
      flag: 'TieredCompilation', value: String(p.tieredCompilation), source: tieredExplicit ? 'explicit' : 'default', area: 'jit',
      rule: {
        pt: 'Padrão ligado: código começa interpretado, depois C1 (rápido), depois C2 (otimizado). Desligar deixa só o C2.',
        en: 'On by default: code starts interpreted, then C1 (fast), then C2 (optimized). Turning it off leaves only C2.',
      },
    },
    {
      flag: 'TieredStopAtLevel', value: String(p.tieredStopAtLevel), source: levelExplicit ? 'explicit' : 'default', area: 'jit',
      rule: {
        pt: 'Padrão 4 (C2 completo). Nível 1 para no C1: aquece rápido, mas nunca chega ao pico do C2.',
        en: 'Default 4 (full C2). Level 1 stops at C1: warms up fast but never reaches C2 peak speed.',
      },
    },
    {
      flag: 'Inline', value: String(p.inlining), source: p.inlining ? 'default' : 'explicit', area: 'jit',
      rule: {
        pt: 'Padrão ligado: o JIT copia o corpo dos métodos pequenos ou quentes para dentro de quem os chama. Desligar custa caro, porque outras otimizações dependem disso.',
        en: 'On by default: the JIT copies the body of small or hot methods into their caller. Turning it off is expensive, because other optimizations depend on it.',
      },
    },
    {
      flag: 'TypeProfileWidth', value: '2', source: 'default', area: 'jit',
      rule: {
        pt: 'Padrão 2: o perfil guarda até 2 tipos por chamada. Com 3 ou mais tipos frequentes, o C2 deixa de embutir e faz uma chamada virtual.',
        en: 'Default 2: the profile keeps up to 2 types per call. With 3 or more frequent types, C2 stops inlining and makes a virtual call.',
      },
    },
    {
      flag: 'CICompilerCount', value: String(ci.total), source: 'derived', area: 'jit',
      rule: ciRule(n, ci, p),
    },
    ...loopSafepointFlags(collector),
    {
      flag: COLLECTOR_FLAG[collector], value: 'true', source: why === 'explicit' ? 'explicit' : 'derived', area: 'gc',
      rule: collectorRule(collector, why, n, p.ramGb),
    },
    {
      flag: 'MaxHeapSize', value: heapFlag, source: 'derived', area: 'gc',
      rule: {
        pt: `Sem -Xmx, o heap máximo é MaxRAMPercentage = 25% da RAM: ${p.ramGb} GB × 25% = ${heap.heapMb} MB.`,
        en: `Without -Xmx, the maximum heap is MaxRAMPercentage = 25% of RAM: ${p.ramGb} GB × 25% = ${heap.heapMb} MB.`,
      },
    },
    {
      flag: 'ParallelGCThreads', value: String(threads.parallel), source: 'derived', area: 'gc',
      rule: collector === 'serial'
        ? {
            pt: 'SerialGC não usa threads de GC paralelas: a pausa roda em uma única thread.',
            en: 'SerialGC uses no parallel GC threads: the pause runs on a single thread.',
          }
        : collector === 'zgc'
          ? {
              pt: 'ZGC: ⌈60% das CPUs⌉ threads para o trabalho paralelo (pausas curtas).',
              en: 'ZGC: ⌈60% of the CPUs⌉ threads for the parallel work (short pauses).',
            }
          : {
              pt: `≤ 8 CPUs: uma thread de GC por CPU. Acima disso: 8 + 5/8 das CPUs extras.${serialCaveat.pt}`,
              en: `≤ 8 CPUs: one GC thread per CPU. Above that: 8 + 5/8 of the extra CPUs.${serialCaveat.en}`,
            },
    },
    {
      flag: 'ConcGCThreads', value: String(threads.concurrent), source: 'derived', area: 'gc',
      rule: collector === 'serial'
        ? {
            pt: 'SerialGC não tem fase concorrente: a pausa roda em uma única thread, parando a aplicação.',
            en: 'SerialGC has no concurrent phase: the pause runs on a single thread, stopping the application.',
          }
        : collector === 'parallel'
          ? {
              pt: 'ParallelGC não tem fase concorrente: todo o trabalho acontece dentro da pausa.',
              en: 'ParallelGC has no concurrent phase: all the work happens inside the pause.',
            }
          : collector === 'zgc'
            ? {
                pt: 'ZGC: ⌈25% das CPUs⌉ threads concorrentes, que trabalham junto com a aplicação.',
                en: 'ZGC: ⌈25% of the CPUs⌉ concurrent threads, working alongside the application.',
              }
            : {
                pt: `G1: threads concorrentes ≈ 1/4 das ParallelGCThreads (mínimo 1).${serialCaveat.pt}`,
                en: `G1: concurrent threads ≈ 1/4 of ParallelGCThreads (minimum 1).${serialCaveat.en}`,
              },
    },
    ...(collector === 'g1' ? g1Flags(heap.regionMb) : []),
    {
      flag: 'java.util.concurrent.ForkJoinPool.common.parallelism', value: String(Math.max(n - 1, 1)), source: 'derived', area: 'cpu',
      rule: {
        pt: 'O pool comum do ForkJoin usa CPUs − 1 threads (mínimo 1), pois a thread chamadora também trabalha.',
        en: 'The ForkJoin common pool uses CPUs − 1 threads (minimum 1), since the calling thread also does work.',
      },
    },
    ...appThreadFlags(p.threads, n),
    {
      flag: 'AOTCacheOutput', value: 'app.aot', source: 'explicit', area: 'aot',
      rule: {
        pt: 'Usada no build: roda a app uma vez (treino) e cria o arquivo de AOT cache com as classes e os perfis. JDK 25 (JEP 483, 514, 515).',
        en: 'Used at build time: runs the app once (training) and creates the AOT cache file with the classes and profiles. JDK 25 (JEP 483, 514, 515).',
      },
    },
    {
      flag: 'AOTCache', value: 'app.aot', source: 'explicit', area: 'aot',
      rule: {
        pt: 'Usada na execução: a JVM carrega as classes e os perfis do arquivo em vez de refazer esse trabalho. Se o cache não servir, a JVM avisa e segue sem ele.',
        en: 'Used at run time: the JVM takes the classes and profiles from the file instead of redoing that work. If the cache is unusable, the JVM warns and carries on without it.',
      },
    },
  ];
}
