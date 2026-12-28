import { activeProcessorCount, ciCompilerCount } from '../flags/rules';
import type { Collector, Compilation, EventKind, HotMethod, MethodState, Params, Scenario, Tier, TimelineEvent } from './types';
import { brokenBet, costFactorsAt, typesSeen } from './bets';
import * as C from './constants';
import { cacheAccepted, type JitLane } from './lanes';
import { createMethodLog } from './methodLog';
import { callsPerRequestMap, createGcLoop, methodIds, usPerRequest, type ThroughputSample } from './throughput';

type Compiler = 'c1' | 'c2';

interface SimMethod extends MethodState {
  tier: Tier;
  calls: number;
  hot?: HotMethod;
  tierBase: number;   // invocations when the method entered tier 2/3 (the step to tier 4 counts from here)
  known: number;      // receiver types the C2 code was compiled for (methods with C2Facts, tier 4)
}
interface Job { m: SimMethod; target: Tier; enqueuedAt: number }
interface CompilerThread { compiler: Compiler; index: number; job: (Job & { start: number; finishAt: number }) | null }

/**
 * Tiered JIT model of a JVM lane (traditional or Quarkus JVM mode), stepped every SIM_STEP_MS of run time.
 * Sampled rps is the capacity (what the app could serve), not the served traffic; GC pauses, concurrent GC threads,
 * barriers and the thread pool cut it (createGcLoop). `events` are the JIT's; `gcEvents` the collector's;
 * `compilations`: the finished ones, sorted by end.
 */
export function runJit(
  lane: JitLane, s: Scenario, p: Params, readyMs: number, runEndMs: number,
): {
  events: TimelineEvent[]; samples: ThroughputSample[]; gcEvents: TimelineEvent[]; collector: Collector;
  compilations: Compilation[];
} {
  const apc = activeProcessorCount(p);
  const { c1, c2 } = ciCompilerCount(apc, p);
  const slowdown = Math.max(1, (Math.min(p.load / C.LOAD_RPS_PER_CPU, apc) + c1 + c2) / apc);
  const duration: Record<Compiler, number> = { c1: C.C1_COMPILE_MS * slowdown, c2: C.C2_COMPILE_MS * slowdown };

  const calls = callsPerRequestMap(s);
  const hotById = new Map(s.hotMethods.map((h) => [h.id, h]));
  // the training profile only helps when tiered compilation can reach C2
  const profiled = cacheAccepted(lane, p) && p.tieredCompilation && p.tieredStopAtLevel === 4;
  const methods: SimMethod[] = methodIds(s).map((id) => ({
    id, tier: 0, invocations: 0, compiling: false, calls: calls.get(id) ?? 1, hot: hotById.get(id), tierBase: 0, known: 0, profiled,
  }));
  const factorsAt = costFactorsAt(s, p);
  const queues: Record<Compiler, Job[]> = { c1: [], c2: [] };
  const threads: CompilerThread[] = [
    ...Array.from({ length: c1 }, (_, index): CompilerThread => ({ compiler: 'c1', index, job: null })),
    ...Array.from({ length: c2 }, (_, index): CompilerThread => ({ compiler: 'c2', index, job: null })),
  ];

  /** CPU µs per request, walked again only when a tier or the cost factors change. */
  let requestUs = 0;
  let costedWith: ReturnType<typeof factorsAt> | null = null;
  const setTier = (m: SimMethod, tier: Tier) => {
    m.tier = tier;
    costedWith = null;
  };
  const requestUsAt = (t: number): number => {
    const factorOf = factorsAt(t);
    if (factorOf !== costedWith) {
      requestUs = usPerRequest(methods, calls, factorOf);
      costedWith = factorOf;
    }
    return requestUs;
  };

  const events: TimelineEvent[] = [];
  const compilations: Compilation[] = [];
  const emit = (t: number, kind: EventKind, data: TimelineEvent['data']) =>
    events.push({ lane, phase: 'run', t, kind, block: 'engine', data });

  const complete = (th: CompilerThread, job: NonNullable<CompilerThread['job']>) => {
    const { m, target, enqueuedAt, start, finishAt: t } = job;
    // a queued job never targets tier 0
    compilations.push({ method: m.id, tier: target as Compilation['tier'], compiler: th.compiler, thread: th.index, enqueuedAt, start, end: t });
    setTier(m, target);
    m.compiling = false;
    if (target === 2 || target === 3) m.tierBase = m.invocations;
    if (target === 4 && m.hot?.c2) m.known = typesSeen(m.hot.c2, p, t);
    emit(t, 'jit.compiled', target === 4 && p.inlining && m.hot?.escapeAnalysis
      ? { method: m.id, tier: target, escapeAnalysis: true }
      : { method: m.id, tier: target });
    if (target !== 4 || !p.inlining) return;
    for (const inlined of m.hot?.inlines ?? []) {
      // with 3 receiver types C2 keeps the virtual call instead of inlining its targets
      if (m.known >= 3 && inlined === m.hot?.c2?.virtualCall) continue;
      emit(t, 'jit.inline', { method: m.id, inlined });
    }
  };

  const startNext = (th: CompilerThread, at: number) => {
    const next = queues[th.compiler].shift();
    if (!next) {
      th.job = null;
      return;
    }
    const start = Math.max(at, next.enqueuedAt);
    th.job = { ...next, start, finishAt: start + duration[th.compiler] };
  };

  /** Next compilation the method's counters ask for, if any. */
  const nextCompile = (m: SimMethod): { target: Tier; compiler: Compiler } | null => {
    if (!p.tieredCompilation) {
      return m.tier === 0 && m.invocations >= C.NO_TIERED_INVOCATION_THRESHOLD ? { target: 4, compiler: 'c2' } : null;
    }
    if (m.tier === 0 && m.invocations >= C.TIER3_INVOCATION_THRESHOLD) {
      if (m.profiled) return { target: 2, compiler: 'c1' };
      return p.tieredStopAtLevel === 1 ? { target: 1, compiler: 'c1' } : { target: 3, compiler: 'c1' };
    }
    if (m.tier === 2 && m.invocations - m.tierBase >= C.AOT_PROFILED_TIER4_THRESHOLD) return { target: 4, compiler: 'c2' };
    if (m.tier === 3 && m.invocations - m.tierBase >= C.TIER4_INVOCATION_THRESHOLD) return { target: 4, compiler: 'c2' };
    return null;
  };

  const gc = createGcLoop(lane, p);
  const samples: ThroughputSample[] = [];
  const log = createMethodLog(methods, Math.floor(runEndMs / C.SIM_STEP_MS) + 1);
  const dtS = C.SIM_STEP_MS / 1000;
  for (let i = 0; i * C.SIM_STEP_MS <= runEndMs; i++) {
    const t = i * C.SIM_STEP_MS;
    if (t < readyMs) {
      const methodsNow = log.record();
      samples.push({ t, rps: 0, get methods() { return methodsNow(); }, compilingThreads: 0, ...gc.idle() });
      continue;
    }

    // 1. finish compilations due by t; a freed thread picks the next job at its exact finish time
    for (const th of threads) {
      while (th.job && th.job.finishAt <= t) {
        const done = th.job;
        complete(th, done);
        startNext(th, done.finishAt);
      }
    }

    // 2. a receiver type the C2 code did not know arrived: its bet fails → back to the interpreter
    for (const m of methods) {
      if (m.tier !== 4 || !m.hot?.c2) continue;
      const reason = brokenBet(m.known, typesSeen(m.hot.c2, p, t), p);
      if (reason) {
        setTier(m, 0);
        m.invocations = 0;
        m.tierBase = 0;
        m.profiled = false;   // the training profile no longer describes this method
        emit(t, 'jit.deopt', { method: m.id, tier: 0, reason });
      }
    }

    // 3. idle compiler threads take queued work
    for (const th of threads) if (!th.job) startNext(th, t);

    // 4. compiler and concurrent GC threads compete with app threads for the CPUs; GC pauses and barriers cut capacity
    const busy = threads.filter((th) => th.job).length;
    const appCpus = Math.max(C.MIN_APP_CPUS, apc - busy * C.COMPILER_THREAD_CPU_SHARE);
    const { served, ...step } = gc.step(t, appCpus, requestUsAt(t));
    const methodsNow = log.record();
    samples.push({ t, get methods() { return methodsNow(); }, compilingThreads: busy, ...step });

    // 5. serve traffic for this step; counters crossing a threshold enqueue a compilation
    const enqueuedAt = t + C.SIM_STEP_MS;
    for (const m of methods) {
      m.invocations += served * m.calls * dtS;
      if (m.compiling) continue;
      const next = nextCompile(m);
      if (!next) continue;
      m.compiling = true;
      queues[next.compiler].push({ m, target: next.target, enqueuedAt });
      emit(enqueuedAt, 'jit.enqueue', { method: m.id, tier: next.target });
    }
  }

  // the last step's enqueues land past the end of the run
  const inRun = events.filter((e) => e.t <= runEndMs).sort((a, b) => a.t - b.t);
  return {
    events: inRun, samples, gcEvents: gc.events.filter((e) => e.t <= runEndMs), collector: gc.collector,
    compilations: compilations.filter((c) => c.end <= runEndMs).sort((a, b) => a.end - b.end),
  };
}
