<script lang="ts">
  import type { LaneId } from '../../../engine/types';
  import { activeProcessorCount } from '../../../flags/rules';
  import { t } from '../../../i18n/i18n';
  import { getJv } from '../../context';
  import { THREAD_COLORS, shortThread } from '../threads';

  let { lane, zoomed = false }: { lane: LaneId; zoomed?: boolean } = $props();

  /** Above this many cores, squares drop their labels to stay a miniature. */
  const LABELLED_MAX = 16;

  const jv = getJv();
  const lang = $derived(jv.lang);
  const st = $derived(jv.state.lanes[lane]);
  const apc = $derived(activeProcessorCount(jv.timeline.params));
  const cores = $derived(Array.from({ length: apc }, (_, i) => ({ i, thread: st.threads.find((th) => th.core === i) ?? null })));
  const waiting = $derived(st.threads.filter((th) => th.core === null));
  const compact = $derived(apc > LABELLED_MAX);
</script>

{#snippet mini()}
  <div class="cores" class:compact>
    {#each cores as c (c.i)}
      <div class="core" data-testid="core" title="{t('map.core', lang)} {c.i}: {c.thread?.name ?? t('map.idle', lang)}">
        {#if !compact}<span class="cn">{t('map.core', lang)} {c.i}</span>{/if}
        {#if c.thread}
          <span class="th" data-testid="core-thread" style:background={THREAD_COLORS[c.thread.kind]}>{compact ? '' : shortThread(c.thread.name)}</span>
        {:else}
          <span class="th idle">{compact ? '' : t('map.idle', lang)}</span>
        {/if}
      </div>
    {/each}
  </div>
  <div class="foot">
    <span>{t('map.activeCpus', lang)}: <b>{apc}</b></span>
    {#if waiting.length}
      <span class="wait">{t('map.waiting', lang)}:
        {#each waiting.slice(0, 4) as th (th.name)}<span class="chip" style:border-color={THREAD_COLORS[th.kind]}>{shortThread(th.name)}</span>{/each}
        {#if waiting.length > 4}<span class="more">+{waiting.length - 4}</span>{/if}
      </span>
    {/if}
  </div>
{/snippet}

{#if zoomed}
  <!-- Task 14: detailed zoom content replaces this scaled-up miniature. -->
  <div class="zoomed">{@render mini()}</div>
{:else}
  {@render mini()}
{/if}

<style>
  .cores { display: grid; grid-template-columns: repeat(auto-fill, minmax(52px, 1fr)); gap: 4px; }
  .core { background: #111827; border: 1px solid #374151; border-radius: 6px; padding: 3px; text-align: center; min-width: 0; }
  .cn { display: block; color: #9ca3af; font-size: 9.5px; }
  .th { display: block; margin-top: 2px; border-radius: 3px; color: #0b1120; font-size: 10px; font-weight: 600; min-height: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; transition: background-color .2s; }
  .th.idle { background: transparent; color: #6b7280; font-weight: 400; }
  .cores.compact { grid-template-columns: repeat(auto-fill, minmax(10px, 1fr)); gap: 2px; }
  .compact .core { padding: 1px; border-radius: 2px; }
  .compact .th { margin: 0; min-height: 8px; }
  .compact .th.idle { background: #1f2937; }
  .foot { display: flex; flex-wrap: wrap; gap: 2px 8px; margin-top: 4px; color: #9ca3af; font-size: 10px; }
  .foot b { color: #e5e7eb; }
  .chip { display: inline-block; margin-left: 2px; padding: 0 4px; border-left: 3px solid; border-radius: 3px; background: #111827; color: #e5e7eb; }
  .more { margin-left: 2px; }
  .zoomed { font-size: 1.3em; }
  .zoomed .cn, .zoomed .th, .zoomed .foot { font-size: 12px; }
  .zoomed .cores:not(.compact) { grid-template-columns: repeat(auto-fill, minmax(90px, 1fr)); }
</style>
