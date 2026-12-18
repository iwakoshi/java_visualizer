<script lang="ts">
  import { ALL_LANES } from '../../engine/lanes';
  import type { BlockId, LaneId } from '../../engine/types';
  import { t } from '../../i18n/i18n';
  import { gcSummary } from '../../engine/gcSummary';
  import { getJv } from '../context';
  import Icon from '../Icon.svelte';
  import LaneBar, { fmtMs } from './LaneBar.svelte';
  import ThroughputChart, { LANE_COLORS } from './ThroughputChart.svelte';

  let { onZoom }: { onZoom: (target: { lane: LaneId; block: BlockId }) => void } = $props();

  const jv = getJv();
  const lang = $derived(jv.lang);
  const uid = $props.id();

  const active = $derived(jv.timeline.lanes.filter((l) => jv.config.lanes.includes(l.lane)));

  /** Tiny pauses (ZGC, 0.5 ms) keep one decimal; "< 0,1%" instead of a misleading 0%. */
  const num = (n: number, d: number) => n.toLocaleString(lang === 'pt' ? 'pt-BR' : 'en-US', { maximumFractionDigits: d });
  function summaryText(l: (typeof active)[number]): string {
    const s = gcSummary(l);
    const pct = s.pausedPct > 0 && s.pausedPct < 0.1 ? `< ${num(0.1, 1)}%` : `${num(s.pausedPct, 1)}%`;
    const max = s.maxPauseMs === null ? '—' : `${num(s.maxPauseMs, s.maxPauseMs < 10 ? 1 : 0)} ms`;
    // the longest pause counts GC pauses only; ZGC allocation stalls are added apart, and only when there are any
    const stalls = s.stalledPct > 0 ? t('compare.gc.stalls', lang).replace('{pct}', s.stalledPct < 0.1 ? `< ${num(0.1, 1)}%` : `${num(s.stalledPct, 1)}%`) : '';
    return t('compare.gc.summary', lang).replace('{pct}', pct).replace('{max}', max) + stalls;
  }

  function toggle(lane: LaneId, on: boolean) {
    jv.config.lanes = ALL_LANES.filter((l) => (l === lane ? on : jv.config.lanes.includes(l)));
  }
</script>

<section class="compare" data-testid="compare-view" aria-labelledby="{uid}-title">
  <h2 class="head" id="{uid}-title"><Icon name="compare" />{t('compare.title', lang)}</h2>

  <div class="row hdr" aria-hidden="true">
    <span class="lbl"></span>
    <span>{t('compare.build', lang)}</span>
    <span>{t('compare.run', lang)}</span>
  </div>

  {#each active as l (l.lane)}
    <div class="row" data-testid="lane-row" data-lane={l.lane}>
      <div class="lbl">
        <span class="name" style:--lane={LANE_COLORS[l.lane]}>{t(`lane.${l.lane}`, lang)}</span>
        <small>{t('compare.readyIn', lang)} {fmtMs(l.readyMs, lang)}</small>
        <small data-testid="gc-summary">{summaryText(l)}</small>
      </div>
      <LaneBar lane={l.lane} phase="build" segments={l.segments.filter((s) => s.phase === 'build')} {onZoom} />
      <LaneBar lane={l.lane} phase="run" segments={l.segments.filter((s) => s.phase === 'run')} readyMs={l.readyMs} {onZoom} />
    </div>
  {/each}

  <ThroughputChart lanes={active} />

  <div class="legend">
    <fieldset class="toggles">
      <legend>{t('compare.lanes', lang)}</legend>
      {#each ALL_LANES as lane (lane)}
        {@const on = jv.config.lanes.includes(lane)}
        <label class="toggle">
          <input type="checkbox" checked={on} disabled={on && jv.config.lanes.length === 1}
            onchange={(e) => toggle(lane, e.currentTarget.checked)} />
          <span class="swatch" class:dashed={lane === 'native'} class:dotted={lane === 'traditional'} class:dashdot={lane === 'traditional-aot'} style:--lane={LANE_COLORS[lane]}></span>
          {t(`lane.${lane}`, lang)}
        </label>
      {/each}
    </fieldset>
    <span class="disclaimer">{t('disclaimer.illustrative', lang)}</span>
  </div>
</section>

<style>
  .compare {
    container: compare / inline-size;
    display: flex; flex-direction: column; gap: 8px;
    background: #1f2937; border: 1px solid #374151; border-radius: 8px; padding: 10px; min-width: 0;
    font-size: 11px;
  }
  .head {
    display: flex; align-items: center; gap: 6px; margin: 0;
    font-size: 11px; font-weight: 600; letter-spacing: .05em; text-transform: uppercase; color: #e5e7eb;
  }
  .row { display: grid; grid-template-columns: 150px minmax(0, 2fr) minmax(0, 3fr); gap: 6px; align-items: center; }
  .hdr { color: #9ca3af; text-transform: uppercase; font-size: 10px; letter-spacing: .04em; }
  .lbl { display: flex; flex-direction: column; min-width: 0; }
  .name { color: #e5e7eb; border-left: 3px solid var(--lane); padding-left: 5px; line-height: 1.25; }
  .lbl small { color: #9ca3af; padding-left: 8px; }
  .legend { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 12px; color: #9ca3af; }
  .toggles { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; border: 0; margin: 0; padding: 0; min-width: 0; }
  .toggles legend { float: left; padding: 0; margin-right: 4px; text-transform: uppercase; font-size: 10px; letter-spacing: .04em; }
  .toggle { display: inline-flex; align-items: center; gap: 5px; color: #d1d5db; cursor: pointer; }
  .toggle input { margin: 0; accent-color: #93c5fd; }
  .toggle input:focus-visible { outline: 2px solid #93c5fd; outline-offset: 1px; }
  .swatch { display: inline-block; width: 14px; height: 0; border-top: 3px solid var(--lane); }
  .swatch.dashed { border-top-style: dashed; }
  .swatch.dotted { border-top-style: dotted; }
  .swatch.dashdot { border-top-style: dashed; border-top-width: 2px; border-image: repeating-linear-gradient(90deg, var(--lane) 0 6px, transparent 6px 8px, var(--lane) 8px 9px, transparent 9px 11px) 1; }
  .disclaimer { font-style: italic; }
  @container compare (max-width: 560px) {
    .row { grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); row-gap: 13px; }
    .row .lbl { grid-column: 1 / -1; flex-direction: row; flex-wrap: wrap; gap: 0 6px; align-items: baseline; }
    .hdr .lbl { display: none; }
  }
</style>
