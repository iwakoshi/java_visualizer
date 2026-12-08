<script lang="ts">
  import type { LaneId } from '../../../engine/types';
  import { t } from '../../../i18n/i18n';
  import { getJv } from '../../context';
  import { shortThread } from '../threads';

  let { lane, zoomed = false }: { lane: LaneId; zoomed?: boolean } = $props();

  const MAX_CHIPS = 8;
  /** Static, illustrative heap regions (GC is out of scope in v1): e = young, o = old, '' = free. */
  const HEAP = ['e', 'o', 'e', '', 'o', 'e', '', 'o', 'e', '', 'o', 'o', 'e', '', '', 'o'] as const;

  const jv = getJv();
  const lang = $derived(jv.lang);
  const st = $derived(jv.state.lanes[lane]);
  const appLoader = $derived(new Set(jv.scenario.classes.filter((c) => c.loader === 'app').map((c) => c.name)));
  /** The app's own classes are the interesting ones; JDK classes only count. */
  const appClasses = $derived(st.loadedClasses.filter((c) => appLoader.has(c)).map((c) => c.split('.').at(-1) ?? c));
  const stacks = $derived(st.threads.filter((th) => th.kind === 'app'));
</script>

{#snippet mini()}
  <div class="area">
    <span class="lbl">{t('map.metaspace', lang)} <b>{st.loadedClasses.length}</b></span>
    <div class="chips">
      {#each appClasses.slice(0, MAX_CHIPS) as c (c)}<span class="chip">{c}</span>{/each}
      {#if appClasses.length > MAX_CHIPS}<span class="chip more">+{appClasses.length - MAX_CHIPS}</span>{/if}
      {#if st.loadedClasses.length === 0}<span class="none">—</span>{/if}
    </div>
  </div>
  <div class="area">
    <span class="lbl">{t('map.stacks', lang)}</span>
    <div class="chips">
      {#each stacks as th (th.name)}<span class="chip stack">{shortThread(th.name)}</span>{:else}<span class="none">—</span>{/each}
    </div>
  </div>
  <div class="area">
    <span class="lbl">{t('map.heap', lang)} <i>({t('map.illustrative', lang)})</i></span>
    <div class="heap" aria-hidden="true">
      {#each HEAP as r, i (i)}<span class={r}></span>{/each}
    </div>
  </div>
{/snippet}

{#if zoomed}
  <!-- Memory has no detailed zoom in v1 (heap/GC come in a later phase): scaled-up miniature. -->
  <div class="zoomed">{@render mini()}</div>
{:else}
  {@render mini()}
{/if}

<style>
  .area + .area { margin-top: 4px; }
  .lbl { color: #9ca3af; font-size: 10px; }
  .lbl b { color: #e5e7eb; font-weight: 600; }
  .lbl i { color: #6b7280; }
  .chips { display: flex; flex-wrap: wrap; gap: 2px; margin-top: 1px; }
  .chip { background: #374151; border-radius: 4px; padding: 0 5px; font-family: ui-monospace, Menlo, monospace; font-size: 10px; }
  .chip.more { color: #9ca3af; }
  .chip.stack { background: #111827; border-left: 3px solid #60a5fa; }
  .none { color: #6b7280; }
  .heap { display: grid; grid-template-columns: repeat(8, 1fr); gap: 2px; margin-top: 2px; }
  .heap span { height: 9px; border-radius: 2px; background: #374151; }
  .heap .e { background: #34d399; }
  .heap .o { background: #fbbf24; }
  .zoomed { font-size: 1.3em; }
  .zoomed .heap span { height: 18px; }
</style>
