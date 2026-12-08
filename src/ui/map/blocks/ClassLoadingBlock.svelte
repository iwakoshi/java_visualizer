<script lang="ts">
  import type { LaneId, Scenario } from '../../../engine/types';
  import { t } from '../../../i18n/i18n';
  import { getJv } from '../../context';

  let { lane, zoomed = false }: { lane: LaneId; zoomed?: boolean } = $props();

  type Loader = Scenario['classes'][number]['loader'];
  const LOADERS: Loader[] = ['bootstrap', 'platform', 'app'];

  const jv = getJv();
  const lang = $derived(jv.lang);
  const st = $derived(jv.state.lanes[lane]);
  const counts = $derived.by(() => {
    const loaded = new Set(st.loadedClasses);
    return LOADERS.map((loader) => {
      const all = jv.scenario.classes.filter((c) => c.loader === loader);
      return { loader, total: all.length, loaded: all.filter((c) => loaded.has(c.name)).length };
    });
  });
  const latest = $derived(st.loadedClasses.at(-1)?.split('.').at(-1) ?? null);
  /** Runtime startup work a traditional framework does here. */
  const step = $derived.by(() => {
    const k = st.activeSegment?.kind;
    return k === 'cl.scan' || k === 'reflection' ? k : null;
  });
</script>

{#snippet mini()}
  {#if lane === 'native'}
    <p class="note">{t('map.buildTime', lang)}</p>
  {/if}
  <ul class="loaders">
    {#each counts as c (c.loader)}
      <li class:done={c.total > 0 && c.loaded === c.total} class:busy={c.loaded > 0 && c.loaded < c.total}>
        <span>{t(`map.loader.${c.loader}`, lang)}</span>
        <span class="n">{c.loaded}/{c.total}{c.total > 0 && c.loaded === c.total ? ' ✓' : ''}</span>
      </li>
    {/each}
  </ul>
  <div class="foot">
    {#if step}<span class="step" class:refl={step === 'reflection'}>{t(`seg.${step}`, lang)}</span>{/if}
    {#if latest}<code class="latest">→ {latest}</code>{/if}
  </div>
  <div class="phases">{t('map.clPhases', lang)}</div>
{/snippet}

{#if zoomed}
  <!-- Task 14: detailed zoom content replaces this scaled-up miniature. -->
  <div class="zoomed">{@render mini()}</div>
{:else}
  {@render mini()}
{/if}

<style>
  .note { margin: 0 0 4px; color: #fb7185; font-size: 10.5px; }
  .loaders { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
  .loaders li { display: flex; justify-content: space-between; gap: 6px; padding: 1px 5px; border-radius: 4px; background: #111827; color: #9ca3af; }
  .loaders li.busy { color: #e5e7eb; box-shadow: inset 3px 0 0 #60a5fa; }
  .loaders li.done { color: #34d399; }
  .n { font-variant-numeric: tabular-nums; }
  .foot { display: flex; align-items: center; gap: 6px; min-height: 18px; margin-top: 3px; }
  .step { background: #fbbf24; color: #0b1120; border-radius: 4px; padding: 0 5px; font-weight: 600; font-size: 10px; }
  .step.refl { background: #fcd34d; }
  .latest { font-family: ui-monospace, Menlo, monospace; font-size: 10.5px; color: #e5e7eb; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .phases { color: #6b7280; font-size: 10px; }
  .zoomed { font-size: 1.3em; }
</style>
