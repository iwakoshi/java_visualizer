// Illustrative durations (ms); not a benchmark.
export const JAVAC_BASE_MS = 3000;
export const JAVAC_PER_BEAN_MS = 10;
export const AP_MS = 500;
export const AUGMENT_BASE_MS = 4000;
export const AUGMENT_PER_BEAN_MS = 15;
export const NATIVE_BASE_MS = 60000;
export const NATIVE_PER_BEAN_MS = 200;
export const JVM_BOOT_MS = 300;
export const SCAN_PER_BEAN_MS = 12;
export const REFLECTION_PER_BEAN_MS = 10;
export const DI_PER_BEAN_MS = 8;
export const QUARKUS_START_PER_BEAN_MS = 2;
/** Exact text the JVM prints when it cannot use the AOT cache (shown verbatim, never translated). */
export const AOT_REJECTED_WARNING = '[warning][aot] Unable to use AOT cache.';
export const AOT_TRAIN_BASE_MS = 10000;
export const AOT_TRAIN_PER_BEAN_MS = 40;
export const AOT_CREATE_BASE_MS = 1500;
export const AOT_CREATE_PER_BEAN_MS = 5;
/** Share of the scan/reflection work left with the AOT cache accepted: measured on a local JDK 25, main's work fell from ~290 to ~130 ms. */
export const AOT_CLASS_WORK_FACTOR = 0.45;
export const NATIVE_START_BASE_MS = 15;
export const NATIVE_START_PER_BEAN_MS = 0.05;

// JIT / throughput model (illustrative; calibrated against the §6.5 rules in tests/unit/jit.test.ts).
export const SIM_STEP_MS = 50;
export const RUN_END_MS = 120000;
export const TIER3_INVOCATION_THRESHOLD = 200;
export const TIER4_INVOCATION_THRESHOLD = 5000;  // counted since entering tier 3
/**
 * -XX:-TieredCompilation, tier 0 → 4: the interpreter starts profiling at 33% (Tier0ProfilingStartPercentage) of 5000
 * calls, and C2 compiles after 5000 profiled ones. CompileThreshold=10000 only counts when set on the command line.
 */
export const NO_TIERED_INVOCATION_THRESHOLD = 1650 + TIER4_INVOCATION_THRESHOLD;
export const C1_COMPILE_MS = 50;
export const C2_COMPILE_MS = 400;
/**
 * JEP 515: with the training profiles in the AOT cache, C2 needs fewer profiled calls before it compiles
 * (illustrative, from the measurement in the spec §3): 60% of the usual tier 4 threshold.
 */
export const AOT_PROFILE_C2_FACTOR = 0.6;
export const AOT_PROFILED_TIER4_THRESHOLD = Math.round(AOT_PROFILE_C2_FACTOR * TIER4_INVOCATION_THRESHOLD);  // 3000
/** Cost of one call, in µs, per tier (0 interpreted, 1/2/3 C1, 4 C2, aot native-image). */
export const COST_US = { 0: 10, 1: 3, 2: 3.2, 3: 3.5, 4: 1, aot: 1.25 } as const;
/** Fraction of a CPU each busy compiler thread takes away from the app. */
export const COMPILER_THREAD_CPU_SHARE = 0.8;
/** Floor of CPUs left for the app while compiler threads run. */
export const MIN_APP_CPUS = 0.25;
/** Offered req/s that keep one CPU busy, for the compile slowdown under load. */
export const LOAD_RPS_PER_CPU = 1000;

// Memory map (spec 2026-12-17-memory-map §3, §6). Sizes are JDK 25 defaults; occupancy is illustrative.
/** Example max heap: 25% (MaxRAMPercentage) of a 2 GB machine. */
export const HEAP_MAX_MB = 512;
export const YOUNG_MB = HEAP_MAX_MB / 3;          // NewRatio=2
export const EDEN_MB = YOUNG_MB * 0.8;            // SurvivorRatio=8
export const SURVIVOR_MB = YOUNG_MB * 0.1;        // each of the two
export const OLD_MB = HEAP_MAX_MB - YOUNG_MB;
/** Segmented code cache of JDK 25 (ReservedCodeCacheSize=240 MB). */
export const CODE_SEGMENT_MB = { 'non-nmethods': 5.6, profiled: 117.2, 'non-profiled': 117.2 } as const;
/** Without tiered compilation (or stopping at level 1) JDK 25 uses one 48 MB code cache, with no segments. */
export const CODE_CACHE_UNSEGMENTED_MB = 48;
export const NON_NMETHODS_USED_MB = 2.4;          // interpreter + stubs, from boot
export const CODE_BLOB_KB = { 1: 6, 2: 8, 3: 10, 4: 14 } as const;
/** Sim ms a replaced ("not entrant") blob stays visible before it is swept. */
export const CODE_DISCARD_VISIBLE_MS = 5000;
export const METASPACE_BASE_MB = 4;
export const METASPACE_PER_BEAN_MB = 0.06;
export const ALLOC_PER_REQUEST_KB = 20;
export const START_ALLOC_PER_BEAN_MB = { traditional: 0.8, 'traditional-aot': 0.36, 'quarkus-jvm': 0.15, native: 0 } as const;
export const START_LIVE_FRACTION = 0.25;          // share of the start allocation that ends in old
export const OLD_CEILING_FRACTION = 0.6;          // old converges to this share of OLD_MB
export const OLD_GC_SCALE = 40;                   // young GCs for old to cover ~63% of the way to the ceiling
export const SURVIVOR_FILL = 0.4;
export const IMAGE_HEAP_BASE_MB = 6;
export const IMAGE_HEAP_PER_BEAN_MB = 0.05;
/** ThreadStackSize = CompilerThreadStackSize = 1024 KB reserved per thread. */
export const STACK_RESERVED_MB = 1;
