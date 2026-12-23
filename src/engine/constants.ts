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
/**
 * Factor on the cost of a virtual call site that sees a third receiver type, and of the C2 code around it: the ratio
 * measured between 3 and 2 types on a local JDK 25 (29.4 ÷ 10.8; spec 2026-12-23-jit-details §7.1). Illustrative.
 */
export const THIRD_TYPE_FACTOR = 2.72;
/**
 * Factor on the cost of all C2 code with -XX:-Inline. Only the loop was measured; the value sits between C2 (1) and C1
 * (3), at the same relative position as in that measurement (spec 2026-12-23-jit-details §7.4). Illustrative.
 */
export const NO_INLINE_C2_FACTOR = 2.4;
/** Fraction of a CPU each busy compiler thread takes away from the app. */
export const COMPILER_THREAD_CPU_SHARE = 0.8;
/** Floor of CPUs left for the app while compiler threads run. */
export const MIN_APP_CPUS = 0.25;
/** Offered req/s that keep one CPU busy, for the compile slowdown under load. */
export const LOAD_RPS_PER_CPU = 1000;

// Memory map (spec 2026-12-17-memory-map §3, §6). Sizes are JDK 25 defaults; occupancy is illustrative.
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
export const OLD_CEILING_FRACTION = 0.6;          // old converges to this share of the old generation
export const IMAGE_HEAP_BASE_MB = 6;
export const IMAGE_HEAP_PER_BEAN_MB = 0.05;
/** ThreadStackSize = CompilerThreadStackSize = 1024 KB reserved per thread. */
export const STACK_RESERVED_MB = 1;

// GC model (spec 2026-12-18-gc-phase §6, §7). Every value below is illustrative, not a benchmark;
// Task 4 calibrates them against the §6 ordering rules (pause: Serial > Parallel ≥ G1 > ZGC; throughput: Parallel > G1 > ZGC).
/** Share of the eden still alive at a young collection (copied to the survivor). Illustrative. */
export const SURVIVE_FRACTION = 0.1;
/** Share of the survivor's previous content promoted to old at each young collection (the rest has died). Illustrative. */
export const TENURE_FRACTION = 0.5;
/** Fixed cost of a young pause (root scanning, safepoint), ms. Illustrative. */
export const YOUNG_BASE_MS = 2;
/** Pause ms per MB copied (to the survivor or promoted) by one GC thread. Illustrative. */
export const COPY_MS_PER_MB = 1.5;
/** Serial/Parallel full GC (and ZGC old cycle) when old passes this share of the old generation. Illustrative. */
export const FULL_GC_OLD_FRACTION = 0.9;
/** Fixed cost of a full pause, ms. Illustrative. */
export const FULL_BASE_MS = 20;
/** Full-pause ms per MB of old marked and compacted by one GC thread. Illustrative. */
export const COMPACT_MS_PER_MB = 2;
/** G1 InitiatingHeapOccupancyPercent (JDK 25 default 45): concurrent mark when old passes 45% of the heap. */
export const G1_IHOP_FRACTION = 0.45;
/** Concurrent-mark ms per MB of old for one concurrent thread (G1 mark, ZGC old cycle). Illustrative. */
export const MARK_MS_PER_MB = 3;
/** Mixed collections after a mark: G1MixedGCCountTarget (JDK 25 default 8). Each frees 1/MIXED_COUNT of the dead old. */
export const MIXED_COUNT = 8;
/** Extra mixed-pause ms per MB of old evacuated by one GC thread. Illustrative. */
export const MIXED_MS_PER_MB = 0.5;
/** Sum of the short pauses of one ZGC cycle, ms (< 1 ms). Illustrative. */
export const ZGC_PAUSE_MS = 0.5;
/** ZGC young cycle: concurrent ms per MB of eden for one concurrent thread. Illustrative. */
export const ZGC_YOUNG_MS_PER_MB = 0.5;
/**
 * ZGC young cycle: fixed concurrent wall ms during which every concurrent thread is busy (roots, reference processing,
 * relocation-set selection), on top of the per-MB work. Like the fixed cost of a young pause, it does not shrink with
 * more cores, so ZGC's CPU cost stays above the pause cost of Parallel/G1 at 16–32 cores (spec §2: no collector has
 * both the highest throughput and the lowest pause; final review, calibrated in tests/unit/gcThroughput.test.ts). Illustrative.
 */
export const ZGC_YOUNG_BASE_MS = 15;
/**
 * ZGC allocation stall: the concurrent work a ZGC may be behind by, ms, before the allocating threads stall until it
 * catches up (JDK log "Allocation Stall"). The allowed backlog is max(the queued cycle's own work, this). Keeps the
 * backlog bounded, so every cycle's work is charged within the run (residual finding after the final review). Illustrative.
 */
export const ZGC_STALL_BACKLOG_MS = 1000;
/** Share of app throughput lost to G1 write barriers. Illustrative. */
export const G1_BARRIER = 0.03;
/** Share of app throughput lost to ZGC load/store barriers. Illustrative. */
export const ZGC_BARRIER = 0.07;
/** Fraction of a CPU each busy concurrent GC thread (G1 mark, ZGC cycle) takes away from the app: a runnable GC thread holds a whole core. Illustrative. */
export const GC_CONC_CPU_SHARE = 1;
/** Barrier cost per collector: Serial and Parallel have none worth modelling. */
export const BARRIER = { serial: 0, parallel: 0, g1: G1_BARRIER, zgc: ZGC_BARRIER } as const;
/** Story ms a stop-the-world pause stays on screen at least (labelled "stretched to be visible"). */
export const PAUSE_MIN_STORY_MS = 300;
/**
 * Lowest displayed paused share of the story. Pauses on screen are thinned so a lane's displayed share tracks its real
 * paused share, but at least this much, so a lane with rare short pauses still shows one now and then. Illustrative.
 */
export const PAUSE_DISPLAY_FLOOR = 0.03;

// Threads and safepoints (spec 2026-12-23-threads-safepoints).
/** Platform threads of the server pool, in every lane: the Tomcat default. */
export const APP_POOL_THREADS = 200;
/**
 * Part of a GC pause spent bringing the app threads to the safepoint, sim ms per collector (JDK log "Reaching
 * safepoint"). Included in the pause's durationMs, and below the shortest pause of each collector. Illustrative.
 */
export const SAFEPOINT_MS = { serial: 0.2, parallel: 0.2, g1: 0.2, zgc: 0.1 } as const;
/** Story ms the arriving stage of a shown pause lasts at most (never more than a third of the shown pause). */
export const SAFEPOINT_STORY_MS = 100;
