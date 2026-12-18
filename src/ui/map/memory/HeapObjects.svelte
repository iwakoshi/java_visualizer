<script lang="ts">
  import type { MemoryState } from '../../../engine/types';
  import { t } from '../../../i18n/i18n';
  import { getJv } from '../../context';
  import { HEAP_COLORS } from './heapColors';
  import { objectDots, type DotArea } from './objects';

  /** Illustrative object dots: born in eden, a few survive each young collection and age toward old (spec §5.4). */
  let { heap, simMs, fast, animate }: { heap: MemoryState['heap']; simMs: number; fast: boolean; animate: boolean } = $props();
  const MAX_DOTS = 24;
  const jv = getJv();
  const lang = $derived(jv.lang);
  const dots = $derived(objectDots(fast ? { ...heap, edenMb: heap.layout.edenMb } : heap, simMs, MAX_DOTS));
  const AREAS: DotArea[] = ['eden', 'survivor', 'old'];
  /** Pops a dot in only if it is born while bars may animate: dots already drawn never replay it. */
  function born(node: HTMLElement, on: boolean) { if (on) node.classList.add('pop'); }
</script>

<div class="objects" data-testid="heap-objects">
  <span class="title">{t('mem.heap.objects', lang)}</span>
  <div class="groups">
    {#each AREAS as area (area)}
      <div class="group" data-area={area}>
        <span class="name">{t(`mem.heap.${area}`, lang)}</span>
        <div class="dots" aria-hidden="true">
          {#each dots.filter((d) => d.area === area) as d (d.id)}
            <span class="dot {area}" use:born={animate} class:held={fast && area === 'eden'} data-testid="obj" data-area={area}
              data-age={d.age} style:--c={HEAP_COLORS[area]}>{area === 'survivor' ? d.age : ''}</span>
          {/each}
        </div>
      </div>
    {/each}
  </div>
  <p class="note">{t('mem.heap.objectsNote', lang)}</p>
</div>

<style>
  .objects { margin-top: 6px; }
  .title { font-size: 10px; font-weight: 600; letter-spacing: .05em; text-transform: uppercase; color: #9ca3af; }
  .groups { display: grid; grid-template-columns: 2fr 1.2fr 1.6fr; gap: 6px; margin-top: 2px; }
  .group { min-width: 0; background: #0b1120; border: 1px solid #1f2937; border-radius: 6px; padding: 3px 5px 4px; }
  .name { display: block; font-size: 9px; color: #6b7280; text-transform: uppercase; letter-spacing: .04em; }
  .dots { display: flex; flex-wrap: wrap; gap: 3px; min-height: 13px; align-content: flex-start; margin-top: 2px; }
  .dot { display: inline-grid; place-items: center; width: 7px; height: 7px; border-radius: 50%; background: var(--c); }
  .dot.survivor { width: 13px; height: 13px; font: 600 8px/1 ui-monospace, Menlo, monospace; color: #0b1120; }
  .dot.old { width: 9px; height: 9px; box-shadow: 0 0 0 1px #0b1120, 0 0 0 2px #fbbf2466; }
  .dot.held { opacity: .45; }
  .dot:global(.pop) { animation: pop .35s ease-out; }
  @keyframes pop { from { transform: scale(0); opacity: 0; } to { transform: scale(1); opacity: 1; } }
  .note { margin: 3px 0 0; font-size: 10px; color: #6b7280; }
  @container map (max-width: 440px) {
    .groups { grid-template-columns: minmax(0, 1fr); }
  }
</style>
