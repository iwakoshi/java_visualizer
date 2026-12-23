<script lang="ts">
  import { loc, t } from '../../i18n/i18n';
  import { getJv } from '../context';
  import Panel from './Panel.svelte';

  const jv = getJv();
  const lang = $derived(jv.lang);
  const lane = $derived(jv.config.lane);
  const latest = $derived(jv.state.lanes[lane].lastEvents.at(-1) ?? null);
  const caption = $derived.by(() => {
    if (!latest) return undefined;
    const { kind, data } = latest;
    const specific = (key: unknown) => (typeof key === 'string' ? jv.scenario.sourceCaptions?.[key]?.[kind] : undefined);
    return specific(data.source) ?? specific(data.reason) ?? jv.scenario.captions[kind];
  });
  const ref = $derived(latest ? jv.scenario.laneRefs?.[lane]?.[latest.kind] ?? jv.scenario.refs[latest.kind] : undefined);
</script>

<Panel title={t('panel.explanation', lang)} color="#34d399" icon="info" testid="explanation-panel">
  <p class="lane">{t(`lane.${lane}` as const, lang)}</p>
  {#if latest}
    <p class="kind"><code>{latest.kind}</code></p>
    {#if caption}<p class="caption">{loc(caption, lang)}</p>{/if}
    {#if ref}<a href={ref} target="_blank" rel="noopener noreferrer">{t('explain.source', lang)} ↗</a>{/if}
  {:else}
    <p class="caption muted">{t('explain.empty', lang)}</p>
  {/if}
</Panel>

<style>
  p { margin: 0 0 6px; }
  .lane { color: #9ca3af; font-size: 11px; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #34d399; font-size: 11px; }
  .caption { line-height: 1.45; }
  .muted { color: #9ca3af; }
  a { color: #93c5fd; font-size: 11px; }
  a:focus-visible { outline: 2px solid #93c5fd; outline-offset: 1px; }
</style>
