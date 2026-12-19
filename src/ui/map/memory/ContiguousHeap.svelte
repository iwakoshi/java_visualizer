<script lang="ts">
  import type { MemoryState } from '../../../engine/types';
  import { t } from '../../../i18n/i18n';
  import { getJv } from '../../context';
  import { HEAP_COLORS } from './heapColors';
  import { fmtMb, pct } from './format';

  /** Serial and Parallel (and native): eden, survivor and old side by side, each as wide as its share of the heap. */
  let { heap, fast, animate, motion }: { heap: MemoryState['heap']; fast: boolean; animate: boolean; motion: boolean } = $props();
  const jv = getJv();
  const lang = $derived(jv.lang);
  const hl = $derived(heap.layout);
  const areas = $derived([
    { id: 'eden', label: t('mem.heap.eden', lang), used: heap.edenMb, size: hl.edenMb },
    { id: 'survivor', label: t('mem.heap.survivor', lang), used: heap.survivorMb, size: hl.survivorMb },
    { id: 'old', label: t('mem.heap.old', lang), used: heap.oldMb, size: hl.oldMb },
  ] as const);
</script>

<div class="areas">
  {#each areas as a (a.id)}
    {@const held = fast && a.id === 'eden'}
    <div class="area" data-testid="heap-{a.id}" data-fast={String(held)} style:flex-grow={a.size / hl.heapMb}>
      <span class="lbl">{a.label} · {held ? t('mem.heap.fast', lang) : `${fmtMb(a.used, lang)} / ${fmtMb(a.size, lang)}`}</span>
      <div class="bar"><span class="fill" class:animate class:held data-motion={String(motion)}
        style:width={held ? '100%' : pct(a.used, a.size)} style:background={HEAP_COLORS[a.id]}></span></div>
    </div>
  {/each}
</div>

<style>
  .areas { display: flex; gap: 4px; }
  .area { flex-basis: 0; min-width: 0; }
  .lbl { display: block; font-size: 10px; color: #9ca3af; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .bar { height: 14px; background: #1f2937; border-radius: 3px; overflow: hidden; margin-top: 2px; }
  .fill { display: block; height: 100%; }
  .fill.animate { transition: width .3s linear; }
  .fill.held { opacity: .45; background-image: repeating-linear-gradient(45deg, transparent 0 6px, #0b112055 6px 12px); }
  @container map (max-width: 440px) {
    .areas { flex-direction: column; }
  }
</style>
