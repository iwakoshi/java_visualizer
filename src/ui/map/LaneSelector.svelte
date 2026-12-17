<script lang="ts">
  import { ALL_LANES } from '../../engine/lanes';
  import type { LaneId } from '../../engine/types';
  import { t } from '../../i18n/i18n';
  import { LANE_COLORS } from '../compare/ThroughputChart.svelte';
  import { getJv } from '../context';

  const LANES = ALL_LANES;

  const jv = getJv();
  const lang = $derived(jv.lang);
</script>

<div class="lanes" role="group" aria-label={t('settings.lane', lang)} data-testid="lane-selector">
  {#each LANES as lane (lane)}
    <button type="button" class="lane" style:--lane={LANE_COLORS[lane]}
      aria-pressed={jv.config.lane === lane} onclick={() => (jv.config.lane = lane)}>
      {t(`lane.${lane}`, lang)}
    </button>
  {/each}
</div>

<style>
  .lanes { display: flex; flex-wrap: wrap; gap: 4px; }
  .lane {
    font: inherit; font-size: 11px; cursor: pointer; text-align: left;
    background: #111827; color: #9ca3af; border: 1px solid #374151; border-left: 3px solid var(--lane);
    border-radius: 6px; padding: 3px 8px;
  }
  .lane:hover { color: #e5e7eb; }
  .lane[aria-pressed='true'] { color: #e5e7eb; background: color-mix(in srgb, var(--lane) 22%, #111827); border-color: var(--lane); }
  .lane:focus-visible { outline: 2px solid #93c5fd; outline-offset: 1px; }
</style>
