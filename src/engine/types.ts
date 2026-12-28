import type { Localized } from '../i18n/types';
import type { HeapLayout } from './heap';
import type { InFlight } from './threads';

export type LaneId = 'traditional' | 'traditional-aot' | 'quarkus-jvm' | 'native';
export type BlockId = 'source' | 'javac' | 'classloading' | 'memory' | 'engine' | 'cpu' | 'augmentation' | 'native-image' | 'aot-cache';
export type Phase = 'build' | 'run';
export type Tier = 0 | 1 | 2 | 3 | 4;       // 0 interpretado, 1 C1 sem profiling, 2 C1 com profiling leve, 3 C1 com profiling, 4 C2
export type NativeTier = 'aot';

export type Collector = 'serial' | 'parallel' | 'g1' | 'zgc';
export type GcChoice = 'default' | Collector;
export type RamGb = 1 | 2 | 4 | 8 | 16;
export type AppThreads = 'platform' | 'virtual';
export type ItemTypes = 1 | 2 | 3;

export interface Params {
  cores: number;                    // núcleos da máquina, 1..256
  containerCpuLimit: number | null; // ex.: 2 ou 0.5; null = sem container
  beans: number;                    // classes/beans da app, 1..2000
  load: number;                     // req/s oferecidas, 1..100000
  tieredCompilation: boolean;
  tieredStopAtLevel: 1 | 4;
  itemTypes: ItemTypes;             // item types the orders carry
  inlining: boolean;                // false = -XX:-Inline
  gc: GcChoice;                     // coletor pedido; 'default' = ergonomia da JVM
  ramGb: RamGb;                     // memória da máquina/container; heap máx = 25%
  aotCache: 'accepted' | 'rejected';   // JDK 25 AOT cache of the traditional-aot lane: usable or rejected at run time
  threads: AppThreads;                 // app requests run on platform (pool) or virtual threads
  ioMs: number;                        // wait per request (I/O), ms, 0..1000
}

export interface SourceFile { path: string; code: string }
export interface BytecodeInstr { offset: number; text: string; line: number }
export interface MethodBytecode { className: string; method: string; instructions: BytecodeInstr[] }
/** What C2 does with a method, for the engine zoom and the deopt rules. */
export interface C2Facts {
  bytes: number;                                      // bytecode size of the method
  calls: string[];                                    // calls always inlined in tier 4, in source order
  receivers: { className: string; fromMs: number }[]; // types reaching the virtual call, by arrival (run ms)
  virtualCall: string;                                // hot method id of that call
  object: { name: string; bytes: number };            // allocation removed by escape analysis
}
export interface HotMethod {
  id: string; className: string; method: string;
  callsPerRequest: number;
  inlines?: string[];               // ids de HotMethod inlinados quando em tier 4
  escapeAnalysis?: boolean;
  c2?: C2Facts;
  stack?: string[];                 // frames below this method during a request, outermost first (memory map)
}
export interface GeneratedArtifact { name: string; kind: 'di' | 'config' | 'proxy' | 'other'; code: string }
export interface ApRound { round: number; annotations: string[]; generated: SourceFile[] }
export interface Scenario {
  id: string;
  title: Localized;
  sources: SourceFile[];
  bytecode: MethodBytecode[];
  apRounds: ApRound[];
  augmentation: GeneratedArtifact[];
  classes: { name: string; loader: 'bootstrap' | 'platform' | 'app' }[];
  hotMethods: HotMethod[];
  anonymousHotMethods: number;      // métodos "do resto da app" que entram na fila do JIT
  captions: Partial<Record<EventKind, Localized>>;
  refs: Partial<Record<EventKind, string>>;   // URL da fonte oficial
  /** Captions for events that carry `data.source` (e.g. classes served from the AOT cache) or `data.reason` (deopts), overriding `captions`. */
  sourceCaptions?: Partial<Record<string, Partial<Record<EventKind, Localized>>>>;
  laneRefs?: Partial<Record<LaneId, Partial<Record<EventKind, string>>>>;   // exceções de refs por pista
}

export type EventKind =
  | 'javac.parse' | 'ap.round' | 'javac.emit' | 'augment.generate' | 'native.analysis' | 'native.compile'
  | 'jvm.boot' | 'native.boot' | 'cl.load' | 'cl.scan' | 'reflection' | 'di.wire' | 'ready'
  | 'jit.enqueue' | 'jit.compiled' | 'jit.inline' | 'jit.deopt'
  | 'aot.train' | 'aot.create' | 'aot.rejected'
  | 'gc.young' | 'gc.full' | 'gc.mixed' | 'gc.concurrent' | 'gc.stall';

const EVENT_KIND_SET: Record<EventKind, true> = {
  'javac.parse': true, 'ap.round': true, 'javac.emit': true, 'augment.generate': true,
  'native.analysis': true, 'native.compile': true, 'jvm.boot': true, 'native.boot': true, 'cl.load': true,
  'cl.scan': true, 'reflection': true, 'di.wire': true, 'ready': true,
  'jit.enqueue': true, 'jit.compiled': true, 'jit.inline': true, 'jit.deopt': true,
  'aot.train': true, 'aot.create': true, 'aot.rejected': true,
  'gc.young': true, 'gc.full': true, 'gc.mixed': true, 'gc.concurrent': true, 'gc.stall': true,
};
/** Todos os EventKind; o Record acima falha na compilação se a união mudar. */
export const EVENT_KINDS = Object.keys(EVENT_KIND_SET) as readonly EventKind[];

export interface TimelineEvent {
  lane: LaneId; phase: Phase; t: number;   // ms simulados desde o início da fase
  kind: EventKind; block: BlockId;
  data: Record<string, string | number | boolean>;
}
export interface Segment {
  lane: LaneId; phase: Phase; kind: EventKind; block: BlockId; start: number; end: number;
  label?: 'interp' | 'c1' | 'c2' | 'warm' | 'aot';   // só nos segmentos de warm-up (Task 8)
}
/** One finished JIT compilation, in run ms. `thread`: index among the threads of its compiler. */
export interface Compilation {
  method: string; tier: 1 | 2 | 3 | 4; compiler: 'c1' | 'c2'; thread: number;
  enqueuedAt: number; start: number; end: number;
}
export interface LaneTimeline {
  lane: LaneId;
  buildEndMs: number;
  readyMs: number;                         // em ms de run
  segments: Segment[];                     // barras do modo comparação
  events: TimelineEvent[];                 // ordenados por (phase, t)
  throughput: { t: number; rps: number }[];// amostras de run, passo SIM_STEP_MS
  samples: LaneSample[];                   // amostras completas de run (alimentam stateAt)
  collector: Collector;                    // coletor resolvido da pista (native: sempre serial)
  compilations: Compilation[];             // ordenadas por end; [] na native
}
/** Heap occupancy and collection counts after the allocations fed so far. */
export interface HeapSample {
  edenMb: number; survivorMb: number; oldMb: number; oldLiveMb: number;
  /** Young collections: `gc.young`, plus ZGC young cycles. Mixed collections count only in `mixedGcs`. */
  youngGcs: number; fullGcs: number; mixedGcs: number;
  /** Every `gc.concurrent` event: G1 marks and ZGC cycles. */
  concurrentCycles: number;
  /** Heap content seeded at readyMs plus every MB allocated since: equals eden + survivor + old + Σ freedMb (rule 9). */
  allocatedMb: number;
}
/** GC cost of one SIM_STEP_MS step: pause ms in it, busy concurrent GC threads (time-weighted), barrier share. */
/** `pausedMs`: the app stopped in the step (GC pauses and ZGC allocation stalls); `stalledMs`: the stall part of it. */
export interface GcStep { pausedMs: number; stalledMs: number; concurrentThreads: number; barrier: number }
/** `heap`: occupancy at the start of the step; `gc`: what GC took from the step (in a sample, the barrier actually applied). */
export interface LaneSample {
  t: number;
  rps: number;                             // capacity: the lower of the CPU and pool limits, pauses included
  cpuRps: number;                          // the CPU limit alone, pauses included; 0 before readyMs
  liveRps: number;                         // rps without the pause cut: what the app serves between pauses; 0 before readyMs
  cpuUs: number;                           // CPU µs per request with the current tiers; 0 before readyMs
  methods: MethodState[];                  // built when first read (methodLog.ts)
  compilingThreads: number; heap: HeapSample; gc: GcStep;
}
export interface Timeline { scenarioId: string; params: Params; lanes: LaneTimeline[]; runEndMs: number; maxBuildMs: number }

/** `profiled`: the AOT cache's training profile still holds for this method (tier 0 → 2 → 4 instead of 0 → 3 → 4). */
export interface MethodState { id: string; tier: Tier | NativeTier; invocations: number; compiling: boolean; profiled: boolean }
export type CodeSegment = 'non-nmethods' | 'profiled' | 'non-profiled';
export interface CodeBlob { method: string; tier: 1 | 2 | 3 | 4; segment: Exclude<CodeSegment, 'non-nmethods'>; discarded: boolean }
export interface MemoryState {
  metaspaceMb: number | null;                       // null on native
  codeCache: {
    segmented: boolean;                             // false with -TieredCompilation or TieredStopAtLevel=1
    reservedMb: number;                             // 240 segmented, 48 unsegmented (JDK 25)
    usedMb: Record<CodeSegment, number>;
    blobs: CodeBlob[];                              // hot methods only, oldest first
    others: Record<'profiled' | 'non-profiled', number>;  // anonymous methods compiled in each segment
  } | null;                                         // null on native
  /** The sample's heap at simMs (eden and allocatedMb advanced inside the step), plus the lane's collector and sizes. */
  heap: HeapSample & {
    collector: Collector;
    layout: HeapLayout;
    imageHeapMb: number | null;                     // native only
    gcIntervalMs: number | null;                    // sim ms between young GCs at the current request rate (null when serving none)
  };
}
/**
 * GC at the current story time. `pause`: a stop-the-world pause on screen, shown for at least PAUSE_MIN_STORY_MS
 * (`stretched` when that minimum outlasts the real pause). `concurrentThreads`: GC threads of the concurrent cycle
 * running at simMs (G1 mark, ZGC cycle), 0 when none.
 */
export interface GcState {
  collector: Collector;
  /**
   * `skipped`: real pauses since the previous displayed one that were not shown (display thinning, see state.ts).
   * `stage`: 'arriving' while the workers reach the safepoint one by one, then 'stopped'. `safepointMs`: the simulated
   * part of durationMs spent arriving; null for an allocation stall, which is not a safepoint (always 'stopped').
   */
  pause: {
    kind: EventKind; durationMs: number; stretched: boolean; skipped: number;
    stage: 'arriving' | 'stopped'; safepointMs: number | null;
  } | null;
  concurrentThreads: number;
}
/** One thread of the illustrative sample: ready to run, on a core (or mounted on a carrier), or waiting. */
export interface SampledThread { name: string; place: 'ready' | 'cpu' | 'waiting' }
export interface SimState {
  storyMs: number; phase: Phase; simMs: number;
  lanes: Record<LaneId, {
    activeSegment: Segment | null;
    loadedClasses: string[];
    methods: MethodState[];
    rps: number;
    ready: boolean;
    /**
     * `paused`: a worker stopped by a GC pause, or already at its safepoint while the others arrive (never on a core).
     * `mounted`: the virtual thread running on this carrier. `idle`: a carrier with nothing to run, so not waiting for
     * a core, and never `paused` (a parked thread is already safe).
     */
    threads: {
      name: string; kind: 'app' | 'jit-c1' | 'jit-c2' | 'gc'; core: number | null;
      paused?: true; mounted?: string; idle?: true;
    }[];
    /**
     * Requests in flight and a sample of their threads; null when requests never wait (ioMs = 0) or the lane is not
     * ready. Held at the pause's start while a pause is shown.
     */
    flight: (InFlight & { threads: AppThreads; sample: SampledThread[] }) | null;
    lastEvents: TimelineEvent[];   // até 5 mais recentes
    memory: MemoryState | null;    // null during the build phase
    gc: GcState;
  }>;
}
