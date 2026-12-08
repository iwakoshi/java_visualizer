import type { Params } from '../engine/types';
import type { Localized } from '../i18n/types';

export type FlagSource = 'default' | 'derived' | 'explicit';
export interface FlagValue {
  flag: string;
  value: string;
  source: FlagSource;
  area: 'cpu' | 'jit' | 'gc';
  rule: Localized;
}

type TieredOpts = Pick<Params, 'tieredCompilation' | 'tieredStopAtLevel'>;

/** Model of JDK 25 os::active_processor_count(): container quota/period wins; CPU shares are ignored (JDK 19+). */
export function activeProcessorCount(p: Pick<Params, 'cores' | 'containerCpuLimit'>): number {
  if (p.containerCpuLimit === null) return p.cores;
  return Math.min(p.cores, Math.max(1, Math.ceil(p.containerCpuLimit)));
}

const log2i = (n: number): number => Math.floor(Math.log2(n));

/** CICompilerCount as in compilationPolicy.cpp (tiered), split between C1 and C2 threads. */
export function ciCompilerCount(
  activeCpus: number,
  opts: TieredOpts = { tieredCompilation: true, tieredStopAtLevel: 4 },
): { total: number; c1: number; c2: number } {
  const log = log2i(Math.max(activeCpus, 1));
  const loglog = log2i(Math.max(log, 1));
  const total = Math.max(Math.floor((log * loglog * 3) / 2), 2);
  if (!opts.tieredCompilation) return { total, c1: 0, c2: total };
  if (opts.tieredStopAtLevel === 1) return { total, c1: total, c2: 0 };
  const c1 = Math.max(Math.floor(total / 3), 1);
  const c2 = Math.max(total - c1, 1);
  return { total, c1, c2 };
}

/** workerPolicy.cpp: 1:1 up to 8 CPUs, then 5/8 of the extra CPUs. */
function parallelGcThreads(n: number): number {
  return n <= 8 ? n : 8 + Math.floor(((n - 8) * 5) / 8);
}

export function computeFlags(p: Params): FlagValue[] {
  const n = activeProcessorCount(p);
  const ci = ciCompilerCount(n, p);
  const pgc = parallelGcThreads(n);
  const cgc = Math.max(Math.floor((pgc + 2) / 4), 1);

  const cpuRule: Localized = p.containerCpuLimit === null
    ? {
        pt: 'Sem container: a JVM enxerga todos os núcleos da máquina.',
        en: 'No container: the JVM sees every core of the machine.',
      }
    : {
        pt: 'Em container, a JVM usa cota/período de CPU (arredondado para cima, mínimo 1), limitado aos núcleos reais. CPU shares são ignoradas desde o JDK 19.',
        en: 'In a container the JVM uses the CPU quota/period (rounded up, minimum 1), capped at the real cores. CPU shares are ignored since JDK 19.',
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
      flag: 'CICompilerCount', value: String(ci.total), source: 'derived', area: 'jit',
      rule: {
        pt: `Com ${n} CPU(s): total = máx(⌊log₂(n) · ⌊log₂(log₂(n))⌋ · 3/2⌋, 2) = ${ci.total}; ${ci.c1} thread(s) C1 e ${ci.c2} C2 (cerca de 1/3 para C1).`,
        en: `With ${n} CPU(s): total = max(⌊log₂(n) · ⌊log₂(log₂(n))⌋ · 3/2⌋, 2) = ${ci.total}; ${ci.c1} C1 and ${ci.c2} C2 thread(s) (about 1/3 go to C1).`,
      },
    },
    {
      flag: 'ParallelGCThreads', value: String(pgc), source: 'derived', area: 'gc',
      rule: {
        pt: '≤ 8 CPUs: uma thread de GC por CPU. Acima disso: 8 + 5/8 das CPUs extras.',
        en: '≤ 8 CPUs: one GC thread per CPU. Above that: 8 + 5/8 of the extra CPUs.',
      },
    },
    {
      flag: 'ConcGCThreads', value: String(cgc), source: 'derived', area: 'gc',
      rule: {
        pt: 'Threads de GC concorrentes ≈ 1/4 das ParallelGCThreads (mínimo 1). Informativo.',
        en: 'Concurrent GC threads ≈ 1/4 of ParallelGCThreads (minimum 1). Informational.',
      },
    },
    {
      flag: 'java.util.concurrent.ForkJoinPool.common.parallelism', value: String(Math.max(n - 1, 1)), source: 'derived', area: 'cpu',
      rule: {
        pt: 'O pool comum do ForkJoin usa CPUs − 1 threads (mínimo 1), pois a thread chamadora também trabalha.',
        en: 'The ForkJoin common pool uses CPUs − 1 threads (minimum 1), since the calling thread also does work.',
      },
    },
  ];
}
