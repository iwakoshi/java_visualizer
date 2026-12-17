<script lang="ts">
  import { EDEN_MB, HEAP_MAX_MB, OLD_MB, SURVIVOR_MB } from '../../../engine/constants';
  import type { LaneId } from '../../../engine/types';
  import { t } from '../../../i18n/i18n';
  import { getJv } from '../../context';
  import { motionAllowed } from '../../motion';
  import Band from './Band.svelte';
  import { fmtMb, pct } from './format';

  let { lane }: { lane: LaneId } = $props();
  const jv = getJv();
  const lang = $derived(jv.lang);
  const heap = $derived(jv.state.lanes[lane].memory?.heap ?? null);
  const motion = motionAllowed();

  /** Last eden seen: a drop is a young collection, which snaps instead of animating. Plain variable on purpose. */
  let lastEden = 0;
  const dropped = $derived.by(() => {
    const eden = heap?.edenMb ?? 0;
    const d = eden < lastEden;
    lastEden = eden;
    return d;
  });
  const animate = $derived(motion && !dropped);
  const areas = $derived(heap ? [
    { id: 'eden', label: t('mem.heap.eden', lang), used: heap.edenMb, size: EDEN_MB, color: '#34d399' },
    { id: 'survivor', label: t('mem.heap.survivor', lang), used: heap.survivorMb, size: SURVIVOR_MB, color: '#2dd4bf' },
    { id: 'old', label: t('mem.heap.old', lang), used: heap.oldMb, size: OLD_MB, color: '#fbbf24' },
  ] : []);
</script>

<Band testid="mem-heap" title={t('map.heap', lang)} value={t('mem.heap.max', lang)}
  caption={t('mem.heap.caption', lang)} href="https://docs.oracle.com/en/java/javase/25/gctuning/">
  {#if heap}
    <p class="simplified">{t('mem.heap.simplified', lang)}</p>
    {#if heap.imageHeapMb !== null}
      <div class="area image" data-testid="heap-image">
        <span class="lbl">{t('mem.heap.image', lang)} · {fmtMb(heap.imageHeapMb, lang)}</span>
        <div class="bar"><span class="fill" style:width="100%" style:background="#fb7185"></span></div>
      </div>
    {/if}
    <div class="areas">
      {#each areas as a (a.id)}
        <div class="area" data-testid="heap-{a.id}" style:flex-grow={a.size / HEAP_MAX_MB}>
          <span class="lbl">{a.label} · {fmtMb(a.used, lang)} / {fmtMb(a.size, lang)}</span>
          <div class="bar"><span class="fill" class:animate data-motion={String(motion)} style:width={pct(a.used, a.size)} style:background={a.color}></span></div>
        </div>
      {/each}
    </div>
    <p class="gcs" data-testid="heap-gcs"><b>{heap.youngGcs}</b> {t('mem.heap.gcs', lang)}</p>
  {/if}
</Band>

<style>
  .simplified { margin: 0 0 5px; font-size: 10px; color: #fbbf24; }
  .areas { display: flex; gap: 4px; }
  .area { flex-basis: 0; min-width: 0; }
  .area.image { margin-bottom: 5px; }
  .lbl { display: block; font-size: 10px; color: #9ca3af; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .bar { height: 14px; background: #1f2937; border-radius: 3px; overflow: hidden; margin-top: 2px; }
  .fill { display: block; height: 100%; }
  .fill.animate { transition: width .3s linear; }
  .gcs { margin: 5px 0 0; font-size: 11px; color: #9ca3af; }
  .gcs b { color: #e5e7eb; font-family: ui-monospace, Menlo, monospace; }
  @container map (max-width: 440px) {
    .areas { flex-direction: column; }
  }
</style>
