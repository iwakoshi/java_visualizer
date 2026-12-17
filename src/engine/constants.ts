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
