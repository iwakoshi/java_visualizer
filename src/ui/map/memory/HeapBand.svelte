<script lang="ts">
  import type { LaneId } from '../../../engine/types';
  import { t } from '../../../i18n/i18n';
  import { getJv } from '../../context';
  import { motionAllowed } from '../../motion';
  import Band from './Band.svelte';
  import ContiguousHeap from './ContiguousHeap.svelte';
  import { gcCountersAt } from './counters';
  import { COLLECTOR_NAME, fmtMb, fmtPause } from './format';
  import { gcStoryGap, isFastGc } from './gcPace';
  import { HEAP_COLORS } from './heapColors';
  import HeapObjects from './HeapObjects.svelte';
  import RegionGrid from './RegionGrid.svelte';

  let { lane }: { lane: LaneId } = $props();
  const jv = getJv();
  const lang = $derived(jv.lang);
  const heap = $derived(jv.state.lanes[lane].memory?.heap ?? null);
  const gc = $derived(jv.state.lanes[lane].gc);
  const simMs = $derived(jv.state.simMs);
  const motion = motionAllowed();

  const storyGap = $derived(gcStoryGap(heap ?? undefined, simMs, jv.timeline));
  const fast = $derived(isFastGc(storyGap));
  const perSecond = $derived(storyGap ? Math.round(1000 / storyGap) : 0);

  /**
   * What the heap drawing depends on besides its fills: the lane, collector, sizes and collections so far. A frame where
   * it changed (a collection, or a new collector or memory setting) snaps instead of animating, so switching `gc` while
   * paused never plays a phantom collection (plan Review Focus 5).
   */
  const shapeKey = $derived(heap
    ? [lane, heap.collector, heap.layout.heapMb, heap.youngGcs, heap.fullGcs, heap.mixedGcs, heap.concurrentCycles].join('|')
    : '');
  /** Key of the previous frame: plain memory, read and written only while computing `animate`. */
  let drawnKey = '';
  const animate = $derived.by(() => {
    void heap;                       // recompute every frame, so animation resumes on the frame after a snap
    const same = shapeKey === drawnKey;
    drawnKey = shapeKey;
    return motion && !fast && same;
  });

  const tl = $derived(jv.timeline.lanes.find((l) => l.lane === lane));
  const counters = $derived(tl ? gcCountersAt(tl, simMs) : null);
  type CountKey = 'young' | 'full' | 'mixed' | 'concurrent' | 'stall';
  const COUNTED: Record<string, CountKey[]> = { serial: ['young', 'full'], parallel: ['young', 'full'], g1: ['young', 'mixed', 'concurrent', 'full'], zgc: ['concurrent', 'stall'] };
  /** G1 lists full GCs and ZGC its allocation stalls only once there is one. */
  const shownCounts = $derived(heap && counters
    ? COUNTED[heap.collector].filter((k) => !(heap.collector === 'g1' && k === 'full' && counters.full === 0) && !(k === 'stall' && counters.stall === 0))
    : []);
  const countLabel = (k: CountKey) => k === 'young' ? t('mem.heap.gcs', lang)
    : k === 'concurrent' ? t(heap?.collector === 'zgc' ? 'mem.heap.count.concurrent.zgc' : 'mem.heap.count.concurrent.g1', lang)
    : t(`mem.heap.count.${k}`, lang);

  const maxText = $derived(heap
    ? t('mem.heap.max', lang).replace('{heap}', fmtMb(heap.layout.heapMb, lang)).replace('{ram}', String(jv.timeline.params.ramGb))
    : '');
  const cycleRunning = $derived(heap !== null && heap.collector !== 'serial' && heap.collector !== 'parallel' && gc.concurrentThreads > 0);
</script>

<Band testid="mem-heap" title={t('map.heap', lang)} value={maxText}
  caption={t('mem.heap.caption', lang)} href="https://docs.oracle.com/en/java/javase/25/gctuning/">
  {#if heap}
    <div class="shape-head" data-testid="mem-heap-shape" data-collector={heap.collector}>
      <span class="collector">{COLLECTOR_NAME[heap.collector]}</span>
      <span class="shape">{t(`mem.heap.shape.${heap.collector}`, lang)}</span>
    </div>
    <div class="body">
      {#if heap.imageHeapMb !== null}
        <div class="area image" data-testid="heap-image">
          <span class="lbl">{t('mem.heap.image', lang)} · {fmtMb(heap.imageHeapMb, lang)}</span>
          <div class="bar"><span class="fill" style:width="100%" style:background={HEAP_COLORS.image}></span></div>
        </div>
      {/if}
      {#if heap.collector === 'g1' || heap.collector === 'zgc'}
        <!-- keyed on lane and collector: RegionGrid keeps the previous roles, which must not leak across lanes -->
        {#key `${lane}|${heap.collector}`}
          <RegionGrid {heap} kind={heap.collector} {fast} {animate} />
        {/key}
      {:else}
        <ContiguousHeap {heap} {fast} {animate} {motion} />
      {/if}
      {#if cycleRunning}
        <p class="cycle" class:moving={motion} data-testid="heap-cycle">
          <span class="stripe" aria-hidden="true"></span>{t(heap.collector === 'zgc' ? 'mem.heap.cycle.zgc' : 'mem.heap.cycle.g1', lang)}
          · <b>{gc.concurrentThreads}</b> {t('mem.mini.threads', lang)}
        </p>
      {/if}
    </div>
    {#if counters}
      <dl class="gcs" class:fast data-testid="heap-gcs" data-fast={String(fast)}>
        {#each shownCounts as k (k)}
          <div class="count" data-testid="gc-count-{k}">
            <dt>{countLabel(k)}</dt><dd><b>{counters[k]}</b></dd>
            {#if fast && (k === 'young' || heap.collector === 'zgc')}<span class="pace">· ~{perSecond} {t(heap.collector === 'zgc' ? 'mem.heap.perSecond.zgc' : 'mem.heap.perSecond', lang)}</span>{/if}
          </div>
        {/each}
        <div class="count" data-testid="gc-last-freed"><dt>{t('mem.heap.lastFreed', lang)}</dt><dd><b>{counters.lastFreedMb === null ? '—' : fmtMb(counters.lastFreedMb, lang)}</b></dd></div>
        <div class="count" data-testid="gc-max-pause"><dt>{t('mem.heap.maxPause', lang)}</dt><dd><b>{fmtPause(counters.maxPauseMs, lang)}</b></dd></div>
      </dl>
    {/if}
    <HeapObjects {heap} {simMs} {fast} {animate} />
  {/if}
</Band>

<style>
  .shape-head { display: flex; align-items: baseline; gap: 6px; margin: 0 0 6px; min-width: 0; }
  .collector { flex: none; font: 600 10px/1.6 ui-monospace, Menlo, monospace; color: #0b1120; background: #e5e7eb; border-radius: 3px; padding: 0 5px; }
  .shape { font-size: 10px; color: #9ca3af; min-width: 0; }
  .area.image { margin-bottom: 5px; }
  .lbl { display: block; font-size: 10px; color: #9ca3af; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .bar { height: 14px; background: #1f2937; border-radius: 3px; overflow: hidden; margin-top: 2px; }
  .fill { display: block; height: 100%; }
  .cycle { display: flex; align-items: center; gap: 6px; margin: 5px 0 0; font-size: 10px; color: #c4b5fd; }
  .cycle b { color: #e5e7eb; font-family: ui-monospace, Menlo, monospace; }
  .stripe { flex: none; width: 36px; height: 6px; border-radius: 3px;
    background: repeating-linear-gradient(90deg, #a78bfa 0 6px, #a78bfa33 6px 12px); background-size: 12px 100%; }
  .cycle.moving .stripe { animation: run 0.8s linear infinite; }
  @keyframes run { to { background-position: 12px 0; } }
  .gcs { display: flex; flex-wrap: wrap; gap: 4px 14px; margin: 6px 0 0; font-size: 11px; color: #9ca3af; }
  .count { display: flex; flex-wrap: wrap; gap: 0 4px; align-items: baseline; min-width: 0; }
  .count dt, .count dd { margin: 0; }
  .count dd { order: -1; }
  .pace { color: #9ca3af; font-size: 11px; }
  .gcs b { color: #e5e7eb; font-family: ui-monospace, Menlo, monospace; }
  .gcs.fast [data-testid='gc-count-young'], .gcs.fast [data-testid='gc-count-concurrent'] { color: #e5e7eb; font-size: 13px; }
  .gcs.fast [data-testid='gc-count-young'] b, .gcs.fast [data-testid='gc-count-concurrent'] b { color: #34d399; }
  @container map (max-width: 440px) {
    .gcs { flex-direction: column; gap: 2px; }
  }
</style>
