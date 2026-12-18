<script lang="ts">
  import { heapLayout } from '../../../engine/heap';
  import type { LaneId } from '../../../engine/types';
  import { t } from '../../../i18n/i18n';
  import { getJv } from '../../context';
  import { motionAllowed } from '../../motion';
  import Band from './Band.svelte';
  import { fmtMb, pct } from './format';
  import { gcStoryGap, isFastGc } from './gcPace';

  let { lane }: { lane: LaneId } = $props();
  const jv = getJv();
  const lang = $derived(jv.lang);
  const heap = $derived(jv.state.lanes[lane].memory?.heap ?? null);
  const motion = motionAllowed();

  /**
   * Young collections already drawn: a render where the count changed is a collection, and its bars snap instead of
   * animating. Updated after the DOM, so the render that sees the new count still compares against the old one.
   */
  let drawnGcs = $state(0);
  $effect(() => { drawnGcs = heap?.youngGcs ?? 0; });
  const storyGap = $derived(gcStoryGap(heap ?? undefined, jv.state.simMs, jv.timeline));
  const fast = $derived(isFastGc(storyGap));
  const perSecond = $derived(storyGap ? Math.round(1000 / storyGap) : 0);
  const animate = $derived(motion && !fast && (heap?.youngGcs ?? 0) === drawnGcs);
  const hl = $derived(heapLayout(jv.timeline.params));
  const areas = $derived(heap ? [
    { id: 'eden', label: t('mem.heap.eden', lang), used: heap.edenMb, size: hl.edenMb, color: '#34d399' },
    { id: 'survivor', label: t('mem.heap.survivor', lang), used: heap.survivorMb, size: hl.survivorMb, color: '#2dd4bf' },
    { id: 'old', label: t('mem.heap.old', lang), used: heap.oldMb, size: hl.oldMb, color: '#fbbf24' },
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
        {@const held = fast && a.id === 'eden'}
        <div class="area" data-testid="heap-{a.id}" data-fast={String(held)} style:flex-grow={a.size / hl.heapMb}>
          <span class="lbl">{a.label} · {held ? t('mem.heap.fast', lang) : `${fmtMb(a.used, lang)} / ${fmtMb(a.size, lang)}`}</span>
          <div class="bar"><span class="fill" class:animate class:held data-motion={String(motion)}
            style:width={held ? '100%' : pct(a.used, a.size)} style:background={a.color}></span></div>
        </div>
      {/each}
    </div>
    <p class="gcs" class:fast data-testid="heap-gcs" data-fast={String(fast)}>
      <b>{heap.youngGcs}</b> {t('mem.heap.gcs', lang)}{#if fast} · ~{perSecond} {t('mem.heap.perSecond', lang)}{/if}
    </p>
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
  .fill.held { opacity: .45; background-image: repeating-linear-gradient(45deg, transparent 0 6px, #0b112055 6px 12px); }
  .gcs.fast { color: #e5e7eb; font-size: 13px; }
  .gcs.fast b { color: #34d399; }
  .gcs b { color: #e5e7eb; font-family: ui-monospace, Menlo, monospace; }
  @container map (max-width: 440px) {
    .areas { flex-direction: column; }
  }
</style>
