<script lang="ts">
  import type { LaneId, MethodState } from '../../../engine/types';
  import { t } from '../../../i18n/i18n';
  import { getJv } from '../../context';

  let { lane, zoomed = false }: { lane: LaneId; zoomed?: boolean } = $props();

  type TierLabel = 'interp' | 'c1' | 'c2' | 'aot';
  const tierLabel = (tier: MethodState['tier']): TierLabel =>
    tier === 'aot' ? 'aot' : tier === 0 ? 'interp' : tier === 4 ? 'c2' : 'c1';

  const jv = getJv();
  const lang = $derived(jv.lang);
  const st = $derived(jv.state.lanes[lane]);
  const named = $derived(jv.scenario.hotMethods.map((h) => {
    const m = st.methods.find((x) => x.id === h.id);
    return { id: h.id, label: tierLabel(m?.tier ?? 0), invocations: m?.invocations ?? 0, compiling: m?.compiling ?? false };
  }));
  /** Illustrative: this app's compiled code fills at most this share of the reserved code cache. */
  const CODE_CACHE_MAX_PCT = 40;
  /** Illustrative code-cache use, growing with the share of methods (named and anonymous) with compiled code. */
  const codeCachePct = $derived(
    st.methods.length ? Math.round((CODE_CACHE_MAX_PCT * st.methods.filter((m) => m.tier !== 0).length) / st.methods.length) : 0,
  );
  const fmt = (n: number) => n.toLocaleString(lang === 'pt' ? 'pt-BR' : 'en-US');
</script>

{#snippet mini()}
  {#if lane === 'native'}
    <p class="note">{t('map.buildTime', lang)}</p>
  {/if}
  <ul class="methods">
    {#each named as m (m.id)}
      <li>
        <span class="tier {m.label}">{t(`seg.${m.label}`, lang)}</span>
        <code>{m.id}()</code>
        <span class="calls">{m.compiling ? t('map.compiling', lang) : `${fmt(m.invocations)} ${t('map.calls', lang)}`}</span>
      </li>
    {/each}
  </ul>
  {#if lane !== 'native'}
    <div class="cc">
      <span>{t('map.codeCache', lang)}</span>
      <span class="bar" role="img" aria-label="{t('map.codeCache', lang)} {codeCachePct}%"><span style:width="{codeCachePct}%"></span></span>
      <span class="pct">{codeCachePct}%</span>
    </div>
  {/if}
{/snippet}

{#if zoomed}
  <!-- Task 14: detailed zoom content replaces this scaled-up miniature. -->
  <div class="zoomed">{@render mini()}</div>
{:else}
  {@render mini()}
{/if}

<style>
  .note { margin: 0 0 4px; color: #fb7185; font-size: 10.5px; }
  .methods { list-style: none; margin: 0; padding: 0; display: grid; gap: 3px; }
  .methods li { display: flex; align-items: center; gap: 5px; min-width: 0; }
  .tier { flex: none; min-width: 42px; text-align: center; border-radius: 4px; padding: 0 4px; font-size: 10px; font-weight: 600; color: #0b1120; transition: background-color .3s; }
  .tier.interp { background: #9ca3af; }
  .tier.c1 { background: #22d3ee; }
  .tier.c2 { background: #a78bfa; }
  .tier.aot { background: #34d399; }
  code { font-family: ui-monospace, Menlo, monospace; font-size: 10.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .calls { margin-left: auto; flex: none; color: #9ca3af; font-size: 10px; font-variant-numeric: tabular-nums; }
  .cc { display: flex; align-items: center; gap: 6px; margin-top: 6px; color: #9ca3af; font-size: 10px; }
  .bar { flex: 1; height: 7px; border-radius: 4px; background: #111827; overflow: hidden; }
  .bar span { display: block; height: 100%; background: #a78bfa; transition: width .3s; }
  .pct { font-variant-numeric: tabular-nums; }
  .zoomed { font-size: 1.3em; }
  .zoomed code, .zoomed .tier, .zoomed .calls, .zoomed .cc { font-size: 13px; }
</style>
